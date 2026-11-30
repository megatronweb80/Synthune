BEGIN;

CREATE TABLE IF NOT EXISTS site_cms_draft (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    revision integer NOT NULL CHECK (revision > 0),
    document jsonb NOT NULL,
    updated_by text REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    lease text,
    lease_until timestamptz
);

CREATE TABLE IF NOT EXISTS site_cms_images (
    name text PRIMARY KEY CHECK (name ~ '^[a-f0-9]{64}\.webp$'),
    original_name text NOT NULL,
    body bytea NOT NULL CHECK (octet_length(body) BETWEEN 12 AND 786432),
    added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS site_cms_releases (
    release text PRIMARY KEY CHECK (release = 'initial' OR release ~ '^[a-f0-9]{32}$'),
    revision integer UNIQUE NOT NULL,
    document jsonb NOT NULL,
    created_by text REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    commit_sha text CHECK (commit_sha ~ '^[a-f0-9]{40}$'),
    verified_at timestamptz
);

COMMIT;
