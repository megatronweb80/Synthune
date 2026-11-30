BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS pro_until timestamptz;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS audio_bytes bigint CHECK (audio_bytes >= 0);
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS cover_bytes bigint CHECK (cover_bytes >= 0);

CREATE TABLE IF NOT EXISTS track_uploads (
    token text PRIMARY KEY,
    owner text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track text NOT NULL,
    audio_bytes bigint,
    audio_type text,
    cover_bytes bigint,
    cover_type text,
    expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
    started boolean NOT NULL DEFAULT false,
    finished boolean NOT NULL DEFAULT false,
    CHECK ((audio_bytes IS NULL) = (audio_type IS NULL)),
    CHECK ((cover_bytes IS NULL) = (cover_type IS NULL))
);
CREATE INDEX IF NOT EXISTS track_uploads_owner ON track_uploads(owner,expires_at);
CREATE INDEX IF NOT EXISTS track_uploads_expiry ON track_uploads(expires_at);

CREATE TABLE IF NOT EXISTS media_deletions (
    key text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION synthune_track_quota(account_id text)
RETURNS TABLE(plan text, track_limit integer, byte_limit bigint, tracks integer, bytes bigint, unknown integer)
LANGUAGE sql STABLE AS $$
    SELECT
      CASE WHEN u.pro_until>now() THEN 'pro' ELSE 'free' END,
      CASE WHEN u.pro_until>now() THEN 20 ELSE 3 END,
      CASE WHEN u.pro_until>now() THEN 1000000000::bigint ELSE 150000000::bigint END,
      count(t.id)::integer,
      COALESCE(sum(COALESCE(t.audio_bytes,0)+COALESCE(t.cover_bytes,0)),0)::bigint,
      count(t.id) FILTER (WHERE t.audio_bytes IS NULL OR
          (t.cover_key IS NOT NULL AND t.cover_bytes IS NULL))::integer
    FROM users u LEFT JOIN tracks t ON t.owner=u.id
    WHERE u.id=account_id GROUP BY u.id,u.pro_until
$$;

COMMIT;
