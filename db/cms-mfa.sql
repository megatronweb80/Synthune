BEGIN;

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS issued_at timestamptz;
ALTER TABLE sessions ALTER COLUMN issued_at SET DEFAULT now();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS cms_mfa_factor text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS cms_mfa_until timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS cms_recovery_until timestamptz;

CREATE TABLE IF NOT EXISTS site_cms_mfa (
    owner text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    factor text NOT NULL CHECK (factor ~ '^[a-f0-9]{32}$'),
    secret text NOT NULL,
    last_step bigint NOT NULL CHECK (last_step >= 0),
    recovery_hashes text[] NOT NULL
);

CREATE TABLE IF NOT EXISTS site_cms_mfa_pending (
    session_hash bytea PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    secret text NOT NULL,
    replaces text,
    expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS site_cms_mfa_attempts (
    owner text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    window_started timestamptz NOT NULL,
    attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 6)
);

COMMIT;
