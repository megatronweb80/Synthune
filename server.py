"""Local Synthune server. Run with Python 3.9–3.12."""
import argparse
import cgi
import hashlib
import hmac
import io
import json
import math
import re
import secrets
import sqlite3
import struct
import time
import uuid
import wave
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
SESSION_AGE = 7 * 24 * 60 * 60
RESET_AGE = 30 * 60
RESET_COOLDOWN = 60
RESET_TOKEN = re.compile(r'[A-Za-z0-9_-]{43}')
MAX_AUDIO = 256 * 1024 * 1024
MAX_IMAGE = 32 * 1024 * 1024
MAX_AVATAR = 5 * 1024 * 1024
AVATAR_TYPES = {'image/png', 'image/jpeg', 'image/webp'}
AUDIO_TYPES = {'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/mp4', 'audio/flac', 'audio/aac', 'audio/webm'}
IMAGE_TYPES = {'image/png', 'image/jpeg', 'image/webp', 'image/gif'}
REGIONS = {'Evropa', 'Azija', 'Afrika', 'Severna Amerika', 'Južna Amerika', 'Okeanija', 'Antarktik'}
DEMO_IDS = ('0', '1', '2', '3', '4', '5')
BROWSER_ID = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}')
TRACK_FIELDS = {'title': 80, 'country': 60, 'region': 30, 'language': 40, 'genre': 40, 'note': 500}
REPORT_REASONS = {'rights', 'voice', 'misleading', 'other'}
MAX_PENDING = 3
EDITABLE_TRACKS = {'draft', 'changes', 'withdrawn'}
REVIEW_ACTIONS = {
    'approve': ('pending', 'published'), 'changes': ('pending', 'changes'),
    'reject': ('pending', 'rejected'), 'hide': ('published', 'hidden'),
    'restore': ('hidden', 'published'), 'dismiss': ('published', 'published'),
}
AUTHOR_REVIEW_DECISIONS = {'approve', 'changes', 'reject'}


class RequestError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


@contextmanager
def database(path):
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.execute('PRAGMA foreign_keys = ON')
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 600_000)


def account_email(value):
    if not isinstance(value, str):
        raise ValueError
    email = value.strip().lower()
    if len(email) > 254 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', email):
        raise RequestError(400, 'Unesi ispravnu adresu e-pošte.')
    return email


def track_records(connection, owner=None, track_id=None, moderation=False, public_author=None, public_playlist=None):
    scope = "tracks.status = 'published'" if owner is None else 'tracks.owner = ?'
    parameters = [] if owner is None else [owner]
    if moderation:
        scope = """(tracks.status IN ('pending','hidden') OR (tracks.status='published'
                    AND EXISTS (SELECT 1 FROM reports WHERE track = tracks.id AND resolved=0)))"""
    if track_id is not None:
        scope += ' AND tracks.id = ?'
        parameters.append(track_id)
    if public_author is not None:
        scope += ' AND tracks.owner = ?'
        parameters.append(public_author)
    if public_playlist is not None:
        scope += ' AND EXISTS (SELECT 1 FROM playlist_items WHERE playlist=? AND track=tracks.id)'
        parameters.append(public_playlist)
    private_fields = ', review_note, first_published' if owner is not None else ''
    report_fields = """, submitted_at,
      (SELECT COUNT(*) FROM reports JOIN tracks AS related ON related.id = reports.track
       WHERE related.owner = tracks.owner AND related.id != tracks.id) AS other_reports""" if moderation else ''
    rows = connection.execute(f"""
        SELECT tracks.id, tracks.owner AS author_id, title, users.name AS artist, country, region, language,
               genre, note, released, tracks.status, cover IS NOT NULL AS has_cover
               {private_fields} {report_fields}
        FROM tracks JOIN users ON users.id = tracks.owner
        WHERE {scope} ORDER BY released DESC, tracks.id
    """, parameters).fetchall()
    return [
        {**{key: row[key] for key in row.keys() if key != 'has_cover'},
         'src': '/media/' + row['id'] + '/audio',
         'cover': '/media/' + row['id'] + '/cover' if row['has_cover'] else '',
         'a': '8088d8', 'b': 'dd95df'}
        for row in rows
    ]


def author_profile(connection, owner, public=False):
    row = connection.execute("""
        SELECT users.name,
               COALESCE(author_profiles.country, (
                   SELECT country FROM tracks WHERE owner=users.id AND status='published'
                   ORDER BY released DESC, id LIMIT 1
               ), '') AS country,
               COALESCE(author_profiles.bio, '') AS bio,
               author_profiles.avatar IS NOT NULL AS has_avatar,
               (author_profiles.owner IS NOT NULL OR EXISTS (
                   SELECT 1 FROM tracks WHERE owner=users.id AND status='published'
               )) AS is_public
        FROM users LEFT JOIN author_profiles ON users.id=author_profiles.owner
        WHERE users.id=?
    """, (owner,)).fetchone()
    if not row or (public and not row['is_public']):
        return None
    return {
        'id': owner, 'name': row['name'], 'country': row['country'], 'bio': row['bio'],
        'avatar': '/media/authors/' + owner + '/avatar' if row['has_avatar'] else '',
        'public': bool(row['is_public']),
    }


def avatar_signature(data, mime_type):
    if mime_type == 'image/png':
        return data.startswith(b'\x89PNG\r\n\x1a\n')
    if mime_type == 'image/jpeg':
        return data.startswith(b'\xff\xd8\xff')
    return len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP'


def audio_signature(data, kind):
    if kind in ('audio/wav', 'audio/x-wav'):
        if len(data) < 44 or data[:4] not in (b'RIFF', b'RF64') or data[8:12] != b'WAVE':
            return False
        try:
            with wave.open(io.BytesIO(data), 'rb') as wav:
                frame_size = wav.getsampwidth() * wav.getnchannels()
                samples = wav.readframes(min(8192, wav.getnframes()))
                if not samples or len(samples) % frame_size:
                    return False
                # Exact PCM silence. Keep scanning until an audible sample or EOF.
                silence = 128 if wav.getsampwidth() == 1 else 0
                if samples.count(silence) == len(samples):
                    for chunk in iter(lambda: wav.readframes(65536), b''):
                        if chunk.count(silence) != len(chunk):
                            return True
                    raise RequestError(400, 'Audio fajl ne sadrži zvuk.')
        except wave.Error as error:
            # Python 3.9 does not decode float or extensible WAV. Review uses the browser player.
            if 'unknown format' not in str(error):
                return False
        except (EOFError, struct.error):
            return False
        return True
    if kind == 'audio/mp4':
        return len(data) >= 16 and data[4:8] == b'ftyp'
    if kind in ('audio/mpeg','audio/aac'):
        if len(data) < 10:
            return False
        return data.startswith(b'ID3') or data[0] == 255 and data[1] & 224 == 224
    signatures = {'audio/ogg': b'OggS', 'audio/flac': b'fLaC', 'audio/webm': b'\x1aE\xdf\xa3'}
    return len(data) >= 16 and data.startswith(signatures[kind])


class Handler(BaseHTTPRequestHandler):
    def send_bytes(self, data, content_type, status=200, headers=(), head=False):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        for key, value in headers:
            self.send_header(key, value)
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def send_json(self, data, status=200, headers=()):
        self.send_bytes(json.dumps(data, ensure_ascii=False).encode(), 'application/json; charset=utf-8',
                        status, (('Cache-Control', 'no-store'), *headers))

    def session_token(self):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get('Cookie', ''))
        except ValueError:
            return ''
        return jar['frek_session'].value if 'frek_session' in jar else ''

    def current_user(self, connection):
        digest = hashlib.sha256(self.session_token().encode()).digest()
        return connection.execute("""
            SELECT users.id, name, is_moderator, uploads_blocked FROM sessions JOIN users ON users.id = sessions.owner
            WHERE token = ? AND expires > ?
        """, (digest, int(time.time()))).fetchone()

    def do_GET(self):
        self.get()

    def do_HEAD(self):
        self.get(head=True)

    def valid_host(self):
        port = self.server.server_port
        return self.headers.get('Host') in {f'127.0.0.1:{port}', f'localhost:{port}'}

    def get(self, head=False):
        if not self.valid_host():
            self.send_error(403)
            return
        path = urlsplit(self.path).path
        if path == '/api/session' and not head:
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                profile = author_profile(connection, user['id']) if user else None
            self.send_json({'user': {**dict(user), 'avatar': profile['avatar']} if user else None})
            return
        if path == '/api/votes' and not head:
            with database(self.server.db) as connection:
                self.send_json(self.vote_state(connection))
            return
        if path == '/api/listens' and not head:
            with database(self.server.db) as connection:
                self.send_json(self.listen_counts(connection))
            return
        if path == '/api/tracks' and not head:
            with database(self.server.db) as connection:
                self.send_json({'tracks': track_records(connection)})
            return
        if path == '/api/my-tracks' and not head:
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                if not user:
                    self.send_json({'error': 'Prijavi se da vidiš svoje pesme.'}, 401)
                    return
                tracks = track_records(connection, owner=user['id'])
            self.send_json({'tracks': tracks})
            return
        stats = re.fullmatch(r'/api/my-tracks/([a-f0-9]{32})/stats', path)
        if stats and not head:
            days = parse_qs(urlsplit(self.path).query, keep_blank_values=True).get('days', ['7'])
            if days not in (['7'], ['30']):
                self.send_json({'error': 'Izaberi period od 7 ili 30 dana.'}, 400)
                return
            self.send_track_stats(stats[1], int(days[0]))
            return
        if path == '/api/my-profile' and not head:
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                if user:
                    self.send_json({'profile': author_profile(connection, user['id'])})
                else:
                    self.send_json({'error': 'Prijavi se da urediš profil.'}, 401)
            return
        author = re.fullmatch(r'/api/authors/([a-f0-9]{32})', path)
        if author and not head:
            owner = author[1]
            with database(self.server.db) as connection:
                profile = author_profile(connection, owner, public=True)
                if not profile:
                    self.send_json({'error': 'Profil autora nije pronađen.'}, 404)
                    return
                viewer = self.current_user(connection)
                follow = 'guest'
                if viewer:
                    if viewer['id'] == owner:
                        follow = 'own'
                    else:
                        follow = 'following' if connection.execute(
                            'SELECT 1 FROM author_follows WHERE follower=? AND author=?', (viewer['id'], owner)
                        ).fetchone() else 'available'
                self.send_json({'profile': profile, 'tracks': track_records(connection, public_author=owner),
                                'follow': follow})
            return
        if path == '/api/following' and not head:
            with database(self.server.db) as connection:
                viewer = self.current_user(connection)
                if not viewer:
                    self.send_json({'error': 'Prijavi se da pratiš autore.'}, 401)
                    return
                authors = connection.execute("""
                    SELECT author FROM author_follows JOIN users ON users.id=author
                    WHERE follower=? ORDER BY users.name COLLATE NOCASE, author
                """, (viewer['id'],))
                self.send_json({'authors': [author_profile(connection, row['author']) for row in authors]})
            return
        if path == '/api/playlists' and not head:
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                if not user:
                    self.send_json({'error': 'Prijavi se da koristiš plejliste.'}, 401)
                    return
                self.send_json({'playlists': self.playlists(connection, user['id'])})
            return
        shared = re.fullmatch(r'/api/shared-playlists/([a-f0-9]{32})', path)
        if shared and not head:
            with database(self.server.db) as connection:
                connection.execute('BEGIN')
                playlist = connection.execute('SELECT id, name FROM playlists WHERE share_token=?',
                                              (shared[1],)).fetchone()
                if not playlist:
                    self.send_json({'error': 'Ovaj link za plejlistu više nije dostupan.'}, 404)
                    return
                published = track_records(connection, public_playlist=playlist['id'])
                available = {track['id'] for track in published}.union(DEMO_IDS)
                order = [row['track'] for row in connection.execute("""
                    SELECT track FROM playlist_items WHERE playlist=? ORDER BY position
                """, (playlist['id'],)) if row['track'] in available]
            self.send_json({'name': playlist['name'], 'order': order, 'tracks': published})
            return
        if path == '/api/moderation' and not head:
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                if not user or not user['is_moderator']:
                    self.send_json({'error': 'Pristup je dozvoljen samo moderatorima.'}, 403)
                    return
                self.send_json(self.moderation_state(connection))
            return
        if path == '/api/notifications' and not head:
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                if not user:
                    self.send_json({'error': 'Prijavi se da vidiš obaveštenja.'}, 401)
                    return
                rows = connection.execute("""
                    SELECT notification_id AS id, tracks.title, decision, track_reviews.note,
                           created, author_read_at IS NOT NULL AS read, '' AS artist, tracks.id AS track
                    FROM track_reviews JOIN tracks ON tracks.id=track_reviews.track
                    WHERE tracks.owner=? AND notification_id IS NOT NULL
                    UNION ALL
                    SELECT publication_notifications.id, tracks.title, 'publication', '',
                           created, read_at IS NOT NULL, users.name, tracks.id
                    FROM publication_notifications JOIN tracks ON tracks.id=publication_notifications.track
                    JOIN users ON users.id=tracks.owner
                    WHERE recipient=? AND tracks.status='published'
                    ORDER BY created DESC, id DESC
                """, (user['id'], user['id']))
                self.send_json({'notifications': [dict(row) for row in rows]})
            return
        avatar = re.fullmatch(r'/media/authors/([a-f0-9]{32})/avatar', path)
        if avatar:
            with database(self.server.db) as connection:
                image = connection.execute('SELECT avatar, avatar_type FROM author_profiles WHERE owner=?',
                                           (avatar[1],)).fetchone()
            if image and image['avatar']:
                self.send_bytes(image['avatar'], image['avatar_type'], headers=(('Cache-Control', 'no-store'),), head=head)
                return
        media = re.fullmatch(r'/media/([a-f0-9]{32})/(audio|cover)', path)
        if media:
            track_id, kind = media.groups()
            with database(self.server.db) as connection:
                user = self.current_user(connection)
                row = connection.execute(f"""
                    SELECT {kind}, {kind}_type FROM tracks
                    WHERE id = ? AND (status = 'published' OR owner = ?
                        OR (? = 1 AND status IN ('pending','hidden')))
                """, (track_id, user['id'] if user else None, user['is_moderator'] if user else 0)).fetchone()
            if row and row[kind]:
                self.send_media(row[kind], row[kind + '_type'], head, no_store=True)
                return
        if path == '/':
            path = '/index.html'
        valid_asset = re.fullmatch(r'/(?:index\.html|studio\.html|pristup\.html|(?:design|public|motion|playlists|account-menu|form-layout|workspace-switch|experience|studio-theme)\.css|(?:public|app|catalog|demo-tracks|i18n|i18n-translations|playback-motion|playlists|account-menu)\.js|(?:cover-[0-5]|hero-listeners(?:-ember|-mono|-daylight(?:-640|-1024)?)?)\.jpg|demo-[0-5]\.wav|(?:synthune-icon(?:-signal|-daylight|-cherry|-coral)?|google-signin)\.png|fonts/(?:typography\.css|(?:chivo|barlow-semi-[4567]00)-latin(?:-ext)?\.woff2|geist(?:-(?:latin(?:-ext)?|cyrillic)\.woff2|\.css|-OFL\.txt)))', path)
        if valid_asset:
            file = ROOT / path[1:]
            if file.is_file():
                mime = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
                        '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png',
                        '.wav': 'audio/wav', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8'}[file.suffix]
                if file.suffix == '.wav':
                    self.send_media(file.read_bytes(), mime, head)
                else:
                    self.send_bytes(file.read_bytes(), mime, head=head)
                return
        self.send_error(404)

    def send_media(self, data, content_type, head, no_store=False):
        headers = [('Accept-Ranges', 'bytes')]
        if no_store:
            headers.append(('Cache-Control', 'private, no-store'))
        request_range = self.headers.get('Range')
        if request_range:
            match = re.fullmatch(r'bytes=(\d{0,12})-(\d{0,12})', request_range)
            start, end = len(data), -1
            if match:
                first, last = match.groups()
                if first:
                    start = int(first)
                    end = min(int(last), len(data) - 1) if last else len(data) - 1
                elif last and int(last) > 0:
                    start = max(0, len(data) - int(last))
                    end = len(data) - 1
            if start > end:
                self.send_bytes(b'', content_type, 416, (*headers, ('Content-Range', f'bytes */{len(data)}')), head)
                return
            headers.append(('Content-Range', f'bytes {start}-{end}/{len(data)}'))
            self.send_bytes(data[start:end+1], content_type, 206, headers, head)
            return
        self.send_bytes(data, content_type, headers=headers, head=head)

    def body_length(self, limit):
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            raise RequestError(400, 'Zahtev nije ispravan.')
        if length < 0 or length > limit:
            raise RequestError(413, 'Otpremanje prelazi dozvoljenu veličinu zahteva.')
        return length

    def do_POST(self):
        path = urlsplit(self.path).path
        try:
            origin = self.headers.get('Origin')
            if not self.valid_host() or origin != 'http://' + self.headers.get('Host', ''):
                raise RequestError(403, 'Zahtev mora da potiče sa sajta Synthune.')
            if path in ('/api/register', '/api/login'):
                self.authenticate(path == '/api/register')
            elif path == '/api/password-reset/request':
                self.request_password_reset(origin)
            elif path == '/api/password-reset/complete':
                self.complete_password_reset()
            elif path == '/api/logout':
                self.logout()
            elif path == '/api/my-profile':
                self.save_profile()
            elif path == '/api/following':
                self.set_following()
            elif path == '/api/playlists':
                self.update_playlist()
            elif path == '/api/tracks':
                self.save_track()
            elif re.fullmatch(r'/api/tracks/[a-f0-9]{32}', path):
                self.save_track(path.rsplit('/', 1)[1])
            elif path == '/api/votes':
                self.vote()
            elif path == '/api/listens':
                self.record_listen()
            elif path == '/api/reports':
                self.report_track()
            elif path == '/api/moderation':
                self.review_track()
            elif path == '/api/notifications/read':
                self.read_notification()
            else:
                raise RequestError(404, 'Stranica nije pronađena.')
        except RequestError as error:
            self.send_json({'error': error.message}, error.status)
        except (ValueError, TypeError):
            self.send_json({'error': 'Zahtev nije ispravan.'}, 400)

    @staticmethod
    def listen_counts(connection, track=None):
        today = datetime.now(ZoneInfo('Europe/Belgrade')).date()
        week = today - timedelta(days=today.weekday())
        rows = connection.execute("""
            SELECT track, COUNT(DISTINCT listener) AS total,
                COUNT(DISTINCT CASE WHEN day BETWEEN ? AND ? THEN listener END) AS weekly
            FROM listens
            WHERE (? IS NULL OR track = ?)
              AND (track IN ('0','1','2','3','4','5') OR EXISTS (
                  SELECT 1 FROM tracks WHERE id = listens.track AND status = 'published'
              ))
            GROUP BY track
        """, (week.isoformat(), today.isoformat(), track, track))
        return {row['track']: {'total': row['total'], 'weekly': row['weekly']} for row in rows}

    def send_track_stats(self, track, days):
        now = datetime.now(ZoneInfo('Europe/Belgrade'))
        today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        start = today - timedelta(days=days - 1)
        first_day, last_day = start.date().isoformat(), today.date().isoformat()
        with database(self.server.db) as connection:
            connection.execute('BEGIN')
            user = self.current_user(connection)
            if not user:
                self.send_json({'error': 'Prijavi se da vidiš statistiku.'}, 401)
                return
            if not connection.execute(
                "SELECT 1 FROM tracks WHERE id=? AND owner=? AND status='published'", (track, user['id'])
            ).fetchone():
                self.send_json({'error': 'Pesma nije pronađena.'}, 404)
                return
            params = (track, first_day, last_day)
            listeners = connection.execute("""
                SELECT COUNT(DISTINCT listener) FROM listens WHERE track=? AND day BETWEEN ? AND ?
            """, params).fetchone()[0]
            daily = dict(connection.execute("""
                SELECT day, COUNT(DISTINCT listener) FROM listens
                WHERE track=? AND day BETWEEN ? AND ? GROUP BY day
            """, params).fetchall())
            votes = connection.execute("""
                SELECT COUNT(*) FROM votes WHERE track=? AND active=1 AND created BETWEEN ? AND ?
            """, (track, int(start.timestamp()), int(now.timestamp()))).fetchone()[0]
        dates = [(start.date() + timedelta(days=offset)).isoformat() for offset in range(days)]
        self.send_json({
            'listeners': listeners, 'votes': votes,
            'daily': [{'day': date, 'listeners': daily.get(date, 0)} for date in dates]
        })

    def record_listen(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        track, browser = payload.get('track'), payload.get('browser')
        elapsed, duration = payload.get('elapsed'), payload.get('duration')
        if not isinstance(track, str) or not isinstance(browser, str) or not BROWSER_ID.fullmatch(browser):
            raise ValueError
        if any(type(value) not in (int, float) or not 0 < value < math.inf for value in (elapsed, duration)):
            raise ValueError
        if elapsed < min(30, duration / 2):
            raise ValueError
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            if track not in DEMO_IDS and not connection.execute(
                "SELECT 1 FROM tracks WHERE id = ? AND status = 'published'", (track,)
            ).fetchone():
                raise RequestError(404, 'Pesma nije pronađena.')
            user = self.current_user(connection)
            listener = 'user:' + user['id'] if user else 'guest:' + browser
            day = datetime.now(ZoneInfo('Europe/Belgrade')).date().isoformat()
            connection.execute("""
                INSERT INTO listens (track, listener, day) VALUES (?, ?, ?)
                ON CONFLICT(track, listener, day) DO NOTHING
            """, (track, listener, day))
            counts = self.listen_counts(connection, track)
        self.send_json(counts)

    def vote_state(self, connection):
        user = self.current_user(connection)
        now = datetime.now(ZoneInfo('Europe/Belgrade'))
        today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        starts = {
            'week': today - timedelta(days=today.weekday()),
            'month': today.replace(day=1),
            'year': today.replace(month=1, day=1),
        }
        charts = {
            period: [dict(row) for row in connection.execute("""
                SELECT track, COUNT(*) AS count FROM votes
                WHERE active = 1 AND created BETWEEN ? AND ?
                  AND (track IN ('0','1','2','3','4','5') OR EXISTS (
                      SELECT 1 FROM tracks WHERE id = votes.track AND status = 'published'
                  ))
                GROUP BY track ORDER BY count DESC, track
            """, (int(start.timestamp()), int(now.timestamp())))]
            for period, start in starts.items()
        }
        voted = []
        owned = []
        if user:
            voted = [row['track'] for row in connection.execute(
                'SELECT track FROM votes WHERE voter = ? AND active = 1', (user['id'],))]
            owned = [row['id'] for row in connection.execute(
                'SELECT id FROM tracks WHERE owner = ?', (user['id'],))]
        return {'signedIn': bool(user), 'voted': voted, 'owned': owned, 'charts': charts}

    def vote(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        track = payload.get('track')
        selected = payload.get('selected')
        if not isinstance(track, str) or not isinstance(selected, bool):
            raise ValueError
        with database(self.server.db) as connection:
            user = self.current_user(connection)
            if not user:
                raise RequestError(401, 'Prijavi se da bi glasao.')
            connection.execute('BEGIN IMMEDIATE')
            if track not in DEMO_IDS:
                row = connection.execute(
                    "SELECT owner FROM tracks WHERE id = ? AND status = 'published'", (track,)
                ).fetchone()
                if not row:
                    raise RequestError(404, 'Pesma nije pronađena.')
                if row['owner'] == user['id']:
                    raise RequestError(403, 'Ne možeš da glasaš za svoju pesmu.')
            if selected:
                connection.execute("""
                    INSERT INTO votes (voter, track, created, active) VALUES (?, ?, ?, 1)
                    ON CONFLICT(voter, track) DO UPDATE SET active = 1
                """, (user['id'], track, int(time.time())))
            else:
                connection.execute('UPDATE votes SET active = 0 WHERE voter = ? AND track = ?', (user['id'], track))
            state = self.vote_state(connection)
        self.send_json(state)

    def authenticate(self, register):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        email = account_email(payload.get('email'))
        password = payload.get('password')
        if not isinstance(password, str):
            raise ValueError
        if not 1 <= len(password) <= 128:
            raise RequestError(400, 'Unesi lozinku do 128 znakova.')
        with database(self.server.db) as connection:
            if register:
                name = payload.get('name')
                if not isinstance(name, str) or not 2 <= len(name.strip()) <= 60 or len(password) < 10:
                    raise RequestError(400, 'Unesi autorsko ime i lozinku od najmanje 10 znakova.')
                salt = secrets.token_bytes(16)
                user = {'id': uuid.uuid4().hex, 'name': name.strip()}
                try:
                    connection.execute('INSERT INTO users (id,email,name,salt,digest) VALUES (?, ?, ?, ?, ?)',
                                       (user['id'], email, user['name'], salt, password_hash(password, salt)))
                except sqlite3.IntegrityError:
                    raise RequestError(409, 'Nalog sa ovom adresom već postoji.')
            else:
                row = connection.execute('SELECT * FROM users WHERE email = ?', (email,)).fetchone()
                digest = password_hash(password, row['salt'] if row else bytes(16))
                if not row or not hmac.compare_digest(digest, row['digest']):
                    raise RequestError(401, 'Adresa ili lozinka nije ispravna.')
                user = {'id': row['id'], 'name': row['name']}
                connection.execute('BEGIN IMMEDIATE')
                if not connection.execute('SELECT 1 FROM users WHERE id=? AND digest=?',
                                          (row['id'], row['digest'])).fetchone():
                    raise RequestError(401, 'Adresa ili lozinka nije ispravna.')
            token = secrets.token_urlsafe(32)
            now = int(time.time())
            connection.execute('DELETE FROM sessions WHERE expires <= ? OR token = ?',
                               (now, hashlib.sha256(self.session_token().encode()).digest()))
            connection.execute('INSERT INTO sessions VALUES (?, ?, ?)',
                               (hashlib.sha256(token.encode()).digest(), user['id'], now + SESSION_AGE))
        self.send_json({'user': user}, headers=(('Set-Cookie', self.session_cookie(token, SESSION_AGE)),))

    def request_password_reset(self, origin):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        email = account_email(payload.get('email'))
        now = int(time.time())
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            connection.execute('DELETE FROM password_resets WHERE expires <= ?', (now,))
            row = connection.execute("""
                SELECT users.id, password_resets.requested
                FROM users LEFT JOIN password_resets ON password_resets.owner=users.id
                WHERE users.email=?
            """, (email,)).fetchone()
            if row and (row['requested'] is None or row['requested'] <= now - RESET_COOLDOWN):
                token = secrets.token_urlsafe(32)
                digest = hashlib.sha256(token.encode()).digest()
                connection.execute('DELETE FROM password_resets WHERE owner=?', (row['id'],))
                connection.execute('INSERT INTO password_resets VALUES (?, ?, ?, ?)',
                                   (row['id'], digest, now, now + RESET_AGE))
                # The local outbox has no HTTP route. Read it with --password-reset-inbox.
                link = f'{origin}/pristup.html?mode=reset#token={token}'
                connection.execute('INSERT INTO password_reset_outbox VALUES (?, ?)', (row['id'], link))
        self.send_json({'accepted': True}, 202)

    def complete_password_reset(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        token, password = payload.get('token'), payload.get('password')
        invalid_link = 'Link je istekao ili je iskorišćen. Zatraži novi link.'
        if not isinstance(token, str) or not RESET_TOKEN.fullmatch(token):
            raise RequestError(400, invalid_link)
        if not isinstance(password, str) or not 10 <= len(password) <= 128:
            raise RequestError(400, 'Lozinka mora imati između 10 i 128 znakova.')
        token_digest = hashlib.sha256(token.encode()).digest()
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            row = connection.execute('SELECT owner FROM password_resets WHERE digest=? AND expires>?',
                                     (token_digest, int(time.time()))).fetchone()
            if not row:
                raise RequestError(400, invalid_link)
            owner = row['owner']
            salt = secrets.token_bytes(16)
            connection.execute('UPDATE users SET salt=?, digest=? WHERE id=?',
                               (salt, password_hash(password, salt), owner))
            connection.execute('DELETE FROM sessions WHERE owner=?', (owner,))
            connection.execute('DELETE FROM password_resets WHERE owner=?', (owner,))
        self.send_json({'reset': True})

    @staticmethod
    def session_cookie(token, age):
        return f'frek_session={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}'

    def logout(self):
        with database(self.server.db) as connection:
            connection.execute('DELETE FROM sessions WHERE token = ?',
                               (hashlib.sha256(self.session_token().encode()).digest(),))
        self.send_json({'user': None}, headers=(('Set-Cookie', self.session_cookie('', 0)),))

    def save_profile(self):
        with database(self.server.db) as connection:
            user = self.current_user(connection)
        if not user:
            raise RequestError(401, 'Prijavi se da urediš profil.')
        length = self.body_length(MAX_AVATAR + 16 * 1024)
        if not re.match(r'multipart/form-data\s*;', self.headers.get('Content-Type', ''), re.I) or not length:
            raise ValueError
        form = cgi.FieldStorage(fp=self.rfile, headers=self.headers,
                                environ={'REQUEST_METHOD': 'POST', 'CONTENT_LENGTH': str(length)},
                                limit=length, max_num_fields=4)
        country, bio = (form.getfirst(field, '') for field in ('country', 'bio'))
        if any(not isinstance(value, str) or len(value.strip()) > limit for value, limit in ((country, 60), (bio, 400))):
            raise RequestError(400, 'Zemlja može imati do 60, a opis do 400 znakova.')
        avatar, mime_type = self.file_field(form, 'avatar', AVATAR_TYPES, MAX_AVATAR)
        if avatar and not avatar_signature(avatar, mime_type):
            raise RequestError(400, 'Profilna slika nije ispravna ili format ne odgovara fajlu.')
        update_avatar = avatar is not None or form.getfirst('remove_avatar') == 'on'
        with database(self.server.db) as connection:
            connection.execute("""
                INSERT INTO author_profiles (owner, country, bio, avatar, avatar_type) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(owner) DO UPDATE SET country=excluded.country, bio=excluded.bio,
                    avatar=CASE WHEN ? THEN excluded.avatar ELSE author_profiles.avatar END,
                    avatar_type=CASE WHEN ? THEN excluded.avatar_type ELSE author_profiles.avatar_type END
            """, (user['id'], country.strip(), bio.strip(), avatar, mime_type, update_avatar, update_avatar))
            profile = author_profile(connection, user['id'])
        self.send_json({'profile': profile})

    def set_following(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        author, selected = payload.get('author'), payload.get('selected')
        if not isinstance(author, str) or not re.fullmatch(r'[a-f0-9]{32}', author) or not isinstance(selected, bool):
            raise ValueError
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            viewer = self.current_user(connection)
            if not viewer:
                raise RequestError(401, 'Prijavi se da pratiš autore.')
            if viewer['id'] == author:
                raise RequestError(403, 'Ne možeš da pratiš sopstveni profil.')
            if selected:
                if not author_profile(connection, author, public=True):
                    raise RequestError(404, 'Profil autora nije pronađen.')
                connection.execute("""
                    INSERT INTO author_follows (follower, author) VALUES (?, ?)
                    ON CONFLICT(follower, author) DO NOTHING
                """, (viewer['id'], author))
            else:
                connection.execute('DELETE FROM author_follows WHERE follower=? AND author=?', (viewer['id'], author))
        self.send_json({'following': selected})

    @staticmethod
    def playlists(connection, owner):
        lists = {}
        rows = connection.execute("""
            SELECT playlists.id, playlists.name, playlists.share_token, playlist_items.track
            FROM playlists LEFT JOIN playlist_items ON playlists.id=playlist_items.playlist
            WHERE owner=? ORDER BY playlists.created DESC, playlists.id, playlist_items.position
        """, (owner,))
        for row in rows:
            playlist = lists.setdefault(row['id'], {
                'id': row['id'], 'name': row['name'], 'tracks': [], 'share': row['share_token']
            })
            if row['track'] is not None:
                playlist['tracks'].append(row['track'])
        return list(lists.values())

    def update_playlist(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        action, playlist, track = (payload.get(key) for key in ('action', 'playlist', 'track'))
        if action not in ('create', 'add', 'remove', 'move', 'share'):
            raise ValueError
        if not isinstance(playlist, str) or not re.fullmatch(r'[a-f0-9]{32}', playlist):
            raise ValueError
        if track is not None and (not isinstance(track, str) or
                                  (track not in DEMO_IDS and not re.fullmatch(r'[a-f0-9]{32}', track))):
            raise ValueError
        if action in ('add', 'remove', 'move') and track is None:
            raise ValueError
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            user = self.current_user(connection)
            if not user:
                raise RequestError(401, 'Prijavi se da koristiš plejliste.')
            owner = user['id']
            if action == 'create':
                name = payload.get('name')
                if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
                    raise RequestError(400, 'Unesi naziv plejliste do 80 znakova.')
                connection.execute("""
                    INSERT INTO playlists (id, owner, name, created) VALUES (?, ?, ?, ?)
                    ON CONFLICT(id) DO NOTHING
                """, (playlist, owner, name.strip(), time.time_ns()))
            if not connection.execute('SELECT 1 FROM playlists WHERE id=? AND owner=?', (playlist, owner)).fetchone():
                raise RequestError(404, 'Plejlista nije pronađena.')
            if action in ('create', 'add') and track is not None:
                exists = connection.execute('SELECT 1 FROM playlist_items WHERE playlist=? AND track=?',
                                            (playlist, track)).fetchone()
                if not exists:
                    if track not in DEMO_IDS and not connection.execute(
                        "SELECT 1 FROM tracks WHERE id=? AND status='published'", (track,)
                    ).fetchone():
                        raise RequestError(404, 'Pesma više nije javno dostupna.')
                    connection.execute("""
                        INSERT INTO playlist_items (playlist, track, position)
                        SELECT ?, ?, COALESCE(MAX(position), -1) + 1 FROM playlist_items WHERE playlist=?
                    """, (playlist, track, playlist))
            elif action == 'remove':
                connection.execute('DELETE FROM playlist_items WHERE playlist=? AND track=?', (playlist, track))
            elif action == 'move':
                direction = payload.get('direction')
                if type(direction) is not int or direction not in (-1, 1):
                    raise ValueError
                items = connection.execute(
                    'SELECT track, position FROM playlist_items WHERE playlist=? ORDER BY position', (playlist,)
                ).fetchall()
                index = next((i for i, item in enumerate(items) if item['track'] == track), None)
                if index is not None and 0 <= index + direction < len(items):
                    source, target = items[index], items[index + direction]
                    connection.executemany('UPDATE playlist_items SET position=? WHERE playlist=? AND track=?',
                                           ((target['position'], playlist, source['track']),
                                            (source['position'], playlist, target['track'])))
            elif action == 'share':
                enabled = payload.get('enabled')
                if not isinstance(enabled, bool):
                    raise ValueError
                if enabled:
                    connection.execute('UPDATE playlists SET share_token=? WHERE id=? AND share_token IS NULL',
                                       (secrets.token_hex(16), playlist))
                else:
                    connection.execute('UPDATE playlists SET share_token=NULL WHERE id=?', (playlist,))
            result = self.playlists(connection, owner)
        self.send_json({'playlists': result, 'playlist': playlist})

    def save_track(self, track_id=None):
        with database(self.server.db) as connection:
            user = self.current_user(connection)
        if not user:
            raise RequestError(401, 'Prijavi se da bi objavio pesmu.')
        length = self.body_length(MAX_AUDIO + MAX_IMAGE + 64 * 1024)
        if not re.match(r'multipart/form-data\s*;', self.headers.get('Content-Type', ''), re.I) or not length:
            raise RequestError(400, 'Zahtev nije ispravan.')
        form = cgi.FieldStorage(fp=self.rfile, headers=self.headers,
                                environ={'REQUEST_METHOD': 'POST', 'CONTENT_LENGTH': str(length)},
                                limit=length, max_num_fields=15)
        action = form.getfirst('action', 'submit')
        if action == 'publish':
            action = 'submit'
        if action not in ('draft', 'submit', 'edit', 'withdraw', 'cancel-review') or (
            not track_id and action not in ('draft', 'submit')
        ):
            raise RequestError(400, 'Zahtev nije ispravan.')
        request_id = form.getfirst('requestId', '')
        if not isinstance(request_id, str) or request_id and not re.fullmatch(r'[a-f0-9]{32}', request_id):
            raise RequestError(400, 'Zahtev nije ispravan.')

        fields = {}
        if action not in ('withdraw','cancel-review'):
            for key, limit in TRACK_FIELDS.items():
                field = form.getfirst(key, '')
                if not isinstance(field, str) or len(field.strip()) > limit:
                    raise RequestError(400, 'Proveri naslov, zemlju, region, jezik i žanr pesme.')
                fields[key] = field.strip()
            if not fields['title'] or fields['region'] and fields['region'] not in REGIONS:
                raise RequestError(400, 'Unesi naslov i proveri izabrani region.')
            if action == 'submit' and form.getfirst('rights') != 'on':
                raise RequestError(400, 'Potvrdi da imaš pravo objavljivanja.')
            audio, audio_type = self.file_field(form, 'file', AUDIO_TYPES, MAX_AUDIO, required=not track_id)
            cover, cover_type = self.file_field(form, 'image', IMAGE_TYPES, MAX_IMAGE)
            if audio and not audio_signature(audio, audio_type):
                raise RequestError(400, 'Audio fajl nije ispravan ili format ne odgovara fajlu.')
            audio_hash = hashlib.sha256(audio).digest() if audio else None

        now = datetime.now(timezone.utc).isoformat()
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            account = connection.execute('SELECT uploads_blocked FROM users WHERE id=?', (user['id'],)).fetchone()
            if account['uploads_blocked'] and (action == 'submit' or not track_id):
                raise RequestError(403, 'Otpremanje i slanje na pregled su blokirani za ovaj nalog.')
            if not track_id and request_id:
                existing = track_records(connection, owner=user['id'], track_id=request_id)
                if existing:
                    self.send_json({'track': existing[0]})
                    return
            previous = None
            if track_id:
                previous = connection.execute("""
                    SELECT status, audio_hash, first_published FROM tracks WHERE id=? AND owner=?
                """, (track_id, user['id'])).fetchone()
                if not previous:
                    raise RequestError(404, 'Pesma nije pronađena.')
            status = previous['status'] if previous else None
            if action in ('withdraw','cancel-review'):
                before, after = ('published','withdrawn') if action == 'withdraw' else ('pending','draft')
                if status not in (before, after):
                    raise RequestError(409, 'Ova promena statusa nije dostupna.')
                connection.execute('UPDATE tracks SET status=? WHERE id=? AND status=?', (after, track_id, before))
            else:
                if previous and status not in EDITABLE_TRACKS:
                    raise RequestError(409, 'Ova promena statusa nije dostupna.')
                if audio and account['uploads_blocked']:
                    raise RequestError(403, 'Otpremanje i slanje na pregled su blokirani za ovaj nalog.')
                if audio and previous and previous['first_published']:
                    raise RequestError(409, 'Audio možeš zameniti samo pre prve objave.')
                next_status = 'pending' if action == 'submit' else status or 'draft'
                if next_status == 'pending':
                    fingerprint = audio_hash or previous['audio_hash']
                    self.validate_submission(connection, user['id'], track_id, fingerprint, fields)
                    if not audio:
                        saved = connection.execute('SELECT audio, audio_type FROM tracks WHERE id=?', (track_id,)).fetchone()
                        if not audio_signature(saved['audio'], saved['audio_type']):
                            raise RequestError(400, 'Audio fajl nije ispravan ili format ne odgovara fajlu.')
                if previous:
                    connection.execute("""
                        UPDATE tracks SET title=?, country=?, region=?, language=?, genre=?, note=?,
                            status=?, submitted_at=CASE WHEN ?='pending' THEN ? ELSE submitted_at END,
                            audio=COALESCE(?,audio), audio_type=COALESCE(?,audio_type),
                            audio_hash=COALESCE(?,audio_hash), cover=COALESCE(?,cover), cover_type=COALESCE(?,cover_type)
                        WHERE id=?
                    """, (*fields.values(), next_status, next_status, now,
                          audio, audio_type, audio_hash, cover, cover_type, track_id))
                else:
                    track_id = request_id or uuid.uuid4().hex
                    connection.execute("""
                        INSERT INTO tracks (id, owner, title, country, region, language, genre, note, released,
                                            audio, audio_type, cover, cover_type, status, audio_hash, submitted_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(id) DO NOTHING
                    """, (track_id, user['id'], *fields.values(), now, audio, audio_type, cover, cover_type,
                          next_status, audio_hash, now if next_status == 'pending' else None))
            records = track_records(connection, owner=user['id'], track_id=track_id)
            if not records:
                raise RequestError(409, 'Zahtev nije ispravan.')
        self.send_json({'track': records[0]}, 201 if action in ('draft','submit') else 200)

    @staticmethod
    def validate_submission(connection, owner, track_id, fingerprint, fields):
        if not all(fields[key] for key in ('country','region','language','genre','note')):
            raise RequestError(400, 'Popuni podatke i opiši kako je AI korišćen.')
        pending = connection.execute("SELECT COUNT(*) FROM tracks WHERE owner=? AND status='pending'", (owner,)).fetchone()[0]
        if pending >= MAX_PENDING:
            raise RequestError(409, 'Možeš imati najviše tri pesme na čekanju.')
        duplicate = connection.execute("""
            SELECT 1 FROM tracks WHERE audio_hash=? AND id != ? AND status != 'draft'
        """, (fingerprint, track_id or '')).fetchone()
        if duplicate:
            raise RequestError(409, 'Isti audio fajl je već poslat ili objavljen.')

    @staticmethod
    def moderation_state(connection):
        reports = {}
        for row in connection.execute('SELECT track, reason, note, resolved FROM reports ORDER BY created DESC'):
            reports.setdefault(row['track'], []).append({'reason': row['reason'], 'note': row['note'], 'resolved': bool(row['resolved'])})
        tracks = track_records(connection, moderation=True)
        tracks.sort(key=lambda track: (track['status'] != 'pending', track['submitted_at'] or track['released']))
        history = connection.execute("""
            SELECT track_reviews.decision, track_reviews.note, track_reviews.created,
                   tracks.title, authors.name AS artist
            FROM track_reviews
            JOIN tracks ON tracks.id = track_reviews.track
            JOIN users AS authors ON authors.id = tracks.owner
            ORDER BY track_reviews.created DESC, track_reviews.rowid DESC
        """)
        return {
            'tracks': [{**track, 'reports': reports.get(track['id'], [])} for track in tracks],
            'history': [dict(review) for review in history],
        }

    def review_track(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        track, decision, note = (payload.get(key) for key in ('track', 'decision', 'note'))
        if not all(isinstance(value, str) for value in (track, decision, note)) or decision not in REVIEW_ACTIONS:
            raise ValueError
        note = note.strip()
        if len(note) > 500 or (decision in ('changes','reject','hide','dismiss') and not note):
            raise RequestError(400, 'Upiši obrazloženje do 500 znakova.')
        now = datetime.now(timezone.utc).isoformat()
        before, after = REVIEW_ACTIONS[decision]
        submission = payload.get('submission')
        if before == 'pending' and not isinstance(submission, str):
            raise RequestError(400, 'Zahtev nije ispravan.')
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            user = self.current_user(connection)
            if not user or not user['is_moderator']:
                raise RequestError(403, 'Pristup je dozvoljen samo moderatorima.')
            if decision == 'dismiss' and not connection.execute(
                'SELECT 1 FROM reports WHERE track=? AND resolved=0', (track,)
            ).fetchone():
                raise RequestError(409, 'Status pesme se u međuvremenu promenio.')
            first_approval = decision == 'approve' and connection.execute(
                'SELECT 1 FROM tracks WHERE id=? AND first_published IS NULL', (track,)
            ).fetchone()
            changed = connection.execute("""
                UPDATE tracks SET status=?, review_note=CASE WHEN ?='dismiss' THEN review_note ELSE ? END,
                    released=CASE WHEN ?='published' THEN COALESCE(first_published,?) ELSE released END,
                    first_published=CASE WHEN ?='published' THEN COALESCE(first_published,?) ELSE first_published END
                WHERE id=? AND status=? AND (status!='pending' OR submitted_at=?)
            """, (after, decision, note, after, now, after, now, track, before, submission if before == 'pending' else None))
            if not changed.rowcount:
                raise RequestError(409, 'Status pesme se u međuvremenu promenio.')
            connection.execute("""
                INSERT INTO track_reviews (track, moderator, decision, note, created, notification_id)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (track, user['id'], decision, note, now,
                  uuid.uuid4().hex if decision in AUTHOR_REVIEW_DECISIONS else None))
            if first_approval:
                connection.execute("""
                    INSERT INTO publication_notifications (id, recipient, track, created)
                    SELECT lower(hex(randomblob(16))), author_follows.follower, tracks.id, ?
                    FROM tracks JOIN author_follows ON author_follows.author=tracks.owner
                    WHERE tracks.id=?
                    ON CONFLICT(recipient, track) DO NOTHING
                """, (now, track))
            if decision in ('hide','restore','dismiss'):
                connection.execute('UPDATE reports SET resolved=1 WHERE track=?', (track,))
            result = self.moderation_state(connection)
        self.send_json(result)

    def read_notification(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        notification = payload.get('id') if isinstance(payload, dict) else None
        if not isinstance(notification, str) or not re.fullmatch(r'[a-f0-9]{32}', notification):
            raise ValueError
        with database(self.server.db) as connection:
            connection.execute('BEGIN IMMEDIATE')
            user = self.current_user(connection)
            if not user:
                raise RequestError(401, 'Prijavi se da vidiš obaveštenja.')
            row = connection.execute("""
                SELECT track_reviews.track FROM track_reviews JOIN tracks ON tracks.id=track_reviews.track
                WHERE notification_id=? AND tracks.owner=?
            """, (notification, user['id'])).fetchone()
            now = int(time.time())
            if row:
                connection.execute("""
                    UPDATE track_reviews SET author_read_at=COALESCE(author_read_at,?) WHERE notification_id=?
                """, (now, notification))
                result = {'track': track_records(connection, owner=user['id'], track_id=row['track'])[0]}
            else:
                publication = connection.execute("""
                    SELECT track, tracks.status FROM publication_notifications JOIN tracks ON tracks.id=track
                    WHERE publication_notifications.id=? AND recipient=?
                """, (notification, user['id'])).fetchone()
                if not publication:
                    raise RequestError(404, 'Obaveštenje nije pronađeno.')
                if publication['status'] != 'published':
                    raise RequestError(410, 'Pesma više nije javno dostupna.')
                connection.execute("""
                    UPDATE publication_notifications SET read_at=COALESCE(read_at,?) WHERE id=?
                """, (now, notification))
                result = {'publicTrack': publication['track']}
        self.send_json(result)

    def report_track(self):
        payload = json.loads(self.rfile.read(self.body_length(4096)))
        if not isinstance(payload, dict):
            raise ValueError
        track, reason, note = (payload.get(key) for key in ('track', 'reason', 'note'))
        if not all(isinstance(item, str) for item in (track, reason, note)) or reason not in REPORT_REASONS or len(note.strip()) > 500:
            raise ValueError
        with database(self.server.db) as connection:
            user = self.current_user(connection)
            if not user:
                raise RequestError(401, 'Prijavi se da prijaviš sadržaj.')
            connection.execute('BEGIN IMMEDIATE')
            if not track_records(connection, track_id=track):
                raise RequestError(404, 'Pesma nije pronađena.')
            connection.execute("""
                INSERT INTO reports (track, reporter, reason, note, created) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(track, reporter) DO UPDATE SET
                    reason=excluded.reason, note=excluded.note, created=excluded.created, resolved=0
            """, (track, user['id'], reason, note.strip(), int(time.time())))
        self.send_json({'ok': True}, 201)

    @staticmethod
    def file_field(form, key, allowed, size, required=False):
        field = form[key] if key in form else None
        if field is None or not getattr(field, 'filename', None):
            if required:
                raise RequestError(400, 'Izaberi audio fajl.')
            return None, None
        if field.type not in allowed:
            if key == 'avatar':
                raise RequestError(400, 'Profilna slika mora biti u formatu JPG, PNG ili WebP.')
            raise RequestError(400, 'Format audio fajla ili omota nije podržan.')
        data = field.file.read(size + 1)
        if not data or len(data) > size:
            limit = size // (1024 * 1024)
            label = {'file': 'Audio fajl', 'avatar': 'Profilna slika'}.get(key, 'Omot')
            raise RequestError(413, f'{label} može imati do {limit} MB.')
        return data, field.type


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766)
    parser.add_argument('--db', type=Path, required=True)
    moderator = parser.add_mutually_exclusive_group()
    moderator.add_argument('--reports', action='store_true', help='List content reports for local review')
    moderator.add_argument('--hide-track', metavar='ID')
    moderator.add_argument('--restore-track', metavar='ID')
    moderator.add_argument('--grant-sole-moderator', action='store_true')
    moderator.add_argument('--grant-moderator', metavar='EMAIL')
    moderator.add_argument('--block-uploads', metavar='EMAIL')
    moderator.add_argument('--unblock-uploads', metavar='EMAIL')
    moderator.add_argument('--reset-listens', action='store_true', help='Clear listening history from the selected database')
    moderator.add_argument('--password-reset-inbox', metavar='EMAIL', help='Read the valid reset message in the local outbox')
    args = parser.parse_args()
    args.db.parent.mkdir(parents=True, exist_ok=True)
    with database(args.db) as connection:
        connection.executescript("""
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                salt BLOB NOT NULL, digest BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token BLOB PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS author_profiles (
                owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                country TEXT NOT NULL, bio TEXT NOT NULL, avatar BLOB, avatar_type TEXT
            );
            CREATE TABLE IF NOT EXISTS password_resets (
                owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                digest BLOB NOT NULL UNIQUE, requested INTEGER NOT NULL, expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS password_reset_outbox (
                owner TEXT PRIMARY KEY REFERENCES password_resets(owner) ON DELETE CASCADE, link TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS votes (
                voter TEXT NOT NULL REFERENCES users(id), track TEXT NOT NULL,
                created INTEGER NOT NULL, PRIMARY KEY (voter, track)
            );
            CREATE INDEX IF NOT EXISTS votes_created ON votes(created);
            CREATE INDEX IF NOT EXISTS votes_track_created ON votes(track, created);
            CREATE TABLE IF NOT EXISTS listens (
                track TEXT NOT NULL, listener TEXT NOT NULL, day TEXT NOT NULL,
                PRIMARY KEY (track, listener, day)
            );
            CREATE INDEX IF NOT EXISTS listens_track_day ON listens(track, day);
            CREATE TABLE IF NOT EXISTS tracks (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id),
                title TEXT NOT NULL, country TEXT NOT NULL, region TEXT NOT NULL, language TEXT NOT NULL,
                genre TEXT NOT NULL, note TEXT NOT NULL, released TEXT NOT NULL,
                audio BLOB NOT NULL, audio_type TEXT NOT NULL, cover BLOB, cover_type TEXT
            );
            CREATE TABLE IF NOT EXISTS author_follows (
                follower TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                author TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                PRIMARY KEY (follower, author), CHECK (follower <> author)
            );
            CREATE INDEX IF NOT EXISTS author_follows_author ON author_follows(author);
            CREATE TABLE IF NOT EXISTS publication_notifications (
                id TEXT PRIMARY KEY, recipient TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                track TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, created TEXT NOT NULL,
                read_at INTEGER, UNIQUE(recipient, track)
            );
            CREATE TABLE IF NOT EXISTS playlists (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL, created INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS playlists_owner ON playlists(owner, created);
            CREATE TABLE IF NOT EXISTS playlist_items (
                playlist TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                track TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY (playlist, track)
            );
        """)
        connection.execute('BEGIN IMMEDIATE')
        playlist_columns = {column['name'] for column in connection.execute('PRAGMA table_info(playlists)')}
        if 'share_token' not in playlist_columns:
            connection.execute('ALTER TABLE playlists ADD COLUMN share_token TEXT')
        connection.execute('CREATE UNIQUE INDEX IF NOT EXISTS playlists_share_token ON playlists(share_token)')
        track_columns = {column['name'] for column in connection.execute('PRAGMA table_info(tracks)')}
        if 'status' not in track_columns:
            connection.execute("ALTER TABLE tracks ADD COLUMN status TEXT NOT NULL DEFAULT 'published'")
        if 'review_note' not in track_columns:
            connection.execute("ALTER TABLE tracks ADD COLUMN review_note TEXT NOT NULL DEFAULT ''")
        if 'submitted_at' not in track_columns:
            connection.execute('ALTER TABLE tracks ADD COLUMN submitted_at TEXT')
        if 'first_published' not in track_columns:
            connection.execute('ALTER TABLE tracks ADD COLUMN first_published TEXT')
            connection.execute("UPDATE tracks SET first_published=released WHERE status IN ('published','withdrawn','hidden')")
        if 'audio_hash' not in track_columns:
            connection.execute('ALTER TABLE tracks ADD COLUMN audio_hash BLOB')
            for row in connection.execute('SELECT id, audio FROM tracks'):
                connection.execute('UPDATE tracks SET audio_hash=? WHERE id=?',
                                   (hashlib.sha256(row['audio']).digest(), row['id']))
        connection.execute('CREATE INDEX IF NOT EXISTS tracks_audio_hash ON tracks(audio_hash)')
        user_columns = {column['name'] for column in connection.execute('PRAGMA table_info(users)')}
        if 'is_moderator' not in user_columns:
            connection.execute('ALTER TABLE users ADD COLUMN is_moderator INTEGER NOT NULL DEFAULT 0')
        if 'uploads_blocked' not in user_columns:
            connection.execute('ALTER TABLE users ADD COLUMN uploads_blocked INTEGER NOT NULL DEFAULT 0')
        vote_columns = {column['name'] for column in connection.execute('PRAGMA table_info(votes)')}
        if 'active' not in vote_columns:
            connection.execute('ALTER TABLE votes ADD COLUMN active INTEGER NOT NULL DEFAULT 1')
        connection.execute("""
            CREATE TABLE IF NOT EXISTS reports (
                track TEXT NOT NULL REFERENCES tracks(id), reporter TEXT NOT NULL REFERENCES users(id),
                reason TEXT NOT NULL, note TEXT NOT NULL, created INTEGER NOT NULL,
                PRIMARY KEY (track, reporter)
            )
        """)
        report_columns = {column['name'] for column in connection.execute('PRAGMA table_info(reports)')}
        if 'resolved' not in report_columns:
            connection.execute('ALTER TABLE reports ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0')
        connection.execute("""
            CREATE TABLE IF NOT EXISTS track_reviews (
                track TEXT NOT NULL REFERENCES tracks(id), moderator TEXT NOT NULL REFERENCES users(id),
                decision TEXT NOT NULL, note TEXT NOT NULL, created TEXT NOT NULL
            )
        """)
        review_columns = {column['name'] for column in connection.execute('PRAGMA table_info(track_reviews)')}
        if 'notification_id' not in review_columns:
            connection.execute('ALTER TABLE track_reviews ADD COLUMN notification_id TEXT')
            decisions = sorted(AUTHOR_REVIEW_DECISIONS)
            connection.execute("""
                UPDATE track_reviews SET notification_id=lower(hex(randomblob(16)))
                WHERE decision IN (?, ?, ?)
            """, decisions)
        if 'author_read_at' not in review_columns:
            connection.execute('ALTER TABLE track_reviews ADD COLUMN author_read_at INTEGER')
        connection.execute('CREATE UNIQUE INDEX IF NOT EXISTS track_reviews_notification ON track_reviews(notification_id)')
        if args.reset_listens:
            deleted = connection.execute('DELETE FROM listens')
            print(f'Listening records cleared: {deleted.rowcount}.')
            return
        if args.password_reset_inbox:
            message = connection.execute("""
                SELECT email, link FROM password_reset_outbox
                JOIN password_resets USING(owner) JOIN users ON users.id=owner
                WHERE email=? AND expires>?
            """, (args.password_reset_inbox.strip().lower(), int(time.time()))).fetchone()
            print(json.dumps(dict(message) if message else None, ensure_ascii=False))
            return
        if args.grant_sole_moderator:
            users = connection.execute('SELECT id FROM users LIMIT 2').fetchall()
            if len(users) != 1:
                parser.error('There must be exactly one existing account.')
            connection.execute('UPDATE users SET is_moderator=1 WHERE id=?', (users[0]['id'],))
            print('Moderator access enabled.')
            return
        if args.grant_moderator or args.block_uploads or args.unblock_uploads:
            email = args.grant_moderator or args.block_uploads or args.unblock_uploads
            if args.grant_moderator:
                changed = connection.execute('UPDATE users SET is_moderator=1 WHERE email=?', (email.strip().lower(),))
            else:
                changed = connection.execute('UPDATE users SET uploads_blocked=? WHERE email=?',
                                             (int(bool(args.block_uploads)), email.strip().lower()))
            if not changed.rowcount:
                parser.error('Account not found.')
            print('Account permissions updated.')
            return
        if args.reports:
            reports = connection.execute("""
                SELECT reports.track, tracks.title, tracks.status, reports.reason, reports.note, reports.created
                FROM reports JOIN tracks ON tracks.id = reports.track ORDER BY reports.created DESC
            """)
            print(json.dumps([dict(row) for row in reports], ensure_ascii=False, indent=2))
            return
        if args.hide_track or args.restore_track:
            track = args.hide_track or args.restore_track
            before, after = ('published', 'hidden') if args.hide_track else ('hidden', 'published')
            changed = connection.execute('UPDATE tracks SET status=? WHERE id=? AND status=?', (after, track, before))
            if not changed.rowcount:
                parser.error('Track does not exist or is in a different state.')
            print(after)
            return
    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        server.db = args.db
        print(f'Synthune: http://127.0.0.1:{args.port}/', flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()
