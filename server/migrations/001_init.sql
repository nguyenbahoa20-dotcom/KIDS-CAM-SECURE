CREATE TABLE IF NOT EXISTS schools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  timezone text NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  viewing_start time(0) NOT NULL DEFAULT '07:30',
  viewing_end time(0) NOT NULL DEFAULT '17:00',
  snapshot_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE schools ADD COLUMN IF NOT EXISTS viewing_start time(0) NOT NULL DEFAULT '07:30';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS viewing_end time(0) NOT NULL DEFAULT '17:00';
ALTER TABLE schools ADD COLUMN IF NOT EXISTS snapshot_enabled boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='schools_viewing_window_order' AND conrelid='schools'::regclass) THEN
    ALTER TABLE schools ADD CONSTRAINT schools_viewing_window_order CHECK (viewing_start < viewing_end);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  email text NOT NULL,
  password_hash text NOT NULL,
  password_reset_required boolean NOT NULL DEFAULT false,
  role text NOT NULL CHECK (role IN ('admin','parent')),
  active boolean NOT NULL DEFAULT true,
  mfa_enabled boolean NOT NULL DEFAULT false,
  mfa_secret_ciphertext text,
  mfa_last_counter bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, email),
  UNIQUE (id, school_id),
  CHECK (NOT mfa_enabled OR mfa_secret_ciphertext IS NOT NULL)
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret_ciphertext text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_required boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_counter bigint;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_mfa_seed_required' AND conrelid='users'::regclass) THEN
    ALTER TABLE users ADD CONSTRAINT users_mfa_seed_required CHECK (NOT mfa_enabled OR mfa_secret_ciphertext IS NOT NULL);
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_global_idx ON users(lower(email));

CREATE TABLE IF NOT EXISTS invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','parent')),
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL,
  school_id uuid NOT NULL,
  issued_by uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, school_id) REFERENCES users(id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (issued_by, school_id) REFERENCES users(id, school_id)
);
CREATE INDEX IF NOT EXISTS password_reset_user_active_idx
  ON password_reset_tokens(user_id, expires_at) WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS cameras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, school_id)
);

CREATE TABLE IF NOT EXISTS camera_grants (
  school_id uuid NOT NULL,
  user_id uuid NOT NULL,
  camera_id uuid NOT NULL,
  granted_by uuid NOT NULL,
  relationship_verified_at timestamptz,
  relationship_verified_by uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (user_id, camera_id),
  FOREIGN KEY (user_id, school_id) REFERENCES users(id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (camera_id, school_id) REFERENCES cameras(id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (granted_by, school_id) REFERENCES users(id, school_id),
  CONSTRAINT camera_grants_relationship_verifier_school_fk FOREIGN KEY (relationship_verified_by, school_id) REFERENCES users(id, school_id),
  CONSTRAINT camera_grants_relationship_verification_pair CHECK ((relationship_verified_at IS NULL) = (relationship_verified_by IS NULL))
);
ALTER TABLE camera_grants ADD COLUMN IF NOT EXISTS relationship_verified_at timestamptz;
ALTER TABLE camera_grants ADD COLUMN IF NOT EXISTS relationship_verified_by uuid;
UPDATE camera_grants SET revoked_at=now()
  WHERE revoked_at IS NULL AND relationship_verified_at IS NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='camera_grants_relationship_verification_pair' AND conrelid='camera_grants'::regclass) THEN
    ALTER TABLE camera_grants ADD CONSTRAINT camera_grants_relationship_verification_pair
      CHECK ((relationship_verified_at IS NULL) = (relationship_verified_by IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='camera_grants_relationship_verifier_school_fk' AND conrelid='camera_grants'::regclass) THEN
    ALTER TABLE camera_grants ADD CONSTRAINT camera_grants_relationship_verifier_school_fk
      FOREIGN KEY (relationship_verified_by, school_id) REFERENCES users(id, school_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  scope text NOT NULL CHECK (length(scope) BETWEEN 1 AND 32),
  subject_hash bytea NOT NULL CHECK (octet_length(subject_hash)=32),
  failures integer NOT NULL CHECK (failures >= 0),
  window_started_at timestamptz NOT NULL,
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope,subject_hash)
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_updated_idx ON auth_rate_limits(updated_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  actor_user_id uuid,
  event_type text NOT NULL CHECK (length(event_type) <= 80),
  target_type text CHECK (length(target_type) <= 40),
  target_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (actor_user_id, school_id) REFERENCES users(id, school_id)
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS audit_school_time_idx ON audit_events(school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS grants_active_user_idx ON camera_grants(user_id, camera_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS camera_ingest_credentials (
  camera_id uuid PRIMARY KEY,
  school_id uuid NOT NULL,
  secret_hash bytea NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (camera_id, school_id) REFERENCES cameras(id, school_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS media_view_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL,
  user_id uuid NOT NULL,
  camera_id uuid NOT NULL,
  auth_session_hash bytea NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, school_id) REFERENCES users(id, school_id) ON DELETE CASCADE,
  FOREIGN KEY (camera_id, school_id) REFERENCES cameras(id, school_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS media_view_tickets (
  token_hash bytea PRIMARY KEY,
  view_session_id uuid NOT NULL REFERENCES media_view_sessions(id) ON DELETE CASCADE,
  reader_id uuid,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE media_view_tickets ADD COLUMN IF NOT EXISTS reader_id uuid;

CREATE TABLE IF NOT EXISTS media_reader_sessions (
  reader_id uuid PRIMARY KEY,
  view_session_id uuid NOT NULL REFERENCES media_view_sessions(id) ON DELETE CASCADE,
  last_kick_attempt_at timestamptz,
  absent_since timestamptz,
  kick_attempts integer NOT NULL DEFAULT 0,
  kicked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_active_view_sessions_idx ON media_view_sessions(expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS media_reader_pending_kick_idx ON media_reader_sessions(last_kick_attempt_at) WHERE kicked_at IS NULL;

-- The runtime API role must not own schema objects or create/alter database objects.
-- This also repairs installations where earlier versions ran migrations as kidscam_app.
DO $$
DECLARE
  object_row record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='kidscam_app') THEN
    FOR object_row IN SELECT tablename FROM pg_tables
      WHERE schemaname='public' AND tableowner='kidscam_app'
    LOOP
      EXECUTE format('ALTER TABLE public.%I OWNER TO %I', object_row.tablename, current_user);
    END LOOP;
    FOR object_row IN SELECT sequencename FROM pg_sequences
      WHERE schemaname='public' AND sequenceowner='kidscam_app'
    LOOP
      EXECUTE format('ALTER SEQUENCE public.%I OWNER TO %I', object_row.sequencename, current_user);
    END LOOP;
    REVOKE CREATE ON SCHEMA public FROM kidscam_app;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE ON SCHEMA public TO kidscam_app;
    GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO kidscam_app;
    GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO kidscam_app;
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO kidscam_app', current_user);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO kidscam_app', current_user);
  END IF;
END $$;
