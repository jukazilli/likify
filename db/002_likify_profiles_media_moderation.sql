-- Likify | Migration 002: Cartões digitais, páginas de links, mídia privada R2 e denúncias
-- Identidade permanece exclusivamente no account.satortenet.com (SATORTENET_APP_CONTRACT v1.0).
-- Sem BEGIN/COMMIT explícito: executada em transação atômica por scripts/db-cli.mjs.

CREATE OR REPLACE FUNCTION prevent_profile_revision_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Revisões de perfil são imutáveis (append-only).'
    USING ERRCODE = '23514';
END;
$$;

-- 1. Metadados de mídia privada no R2 (sem binários no banco)
CREATE TABLE IF NOT EXISTS likify_media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL,
  r2_key text NOT NULL UNIQUE CHECK (r2_key ~ '^likify/(avatar|cover)/[0-9a-f-]{36}\.webp$'),
  kind text NOT NULL CHECK (kind IN ('avatar', 'cover')),
  mime_type text NOT NULL CHECK (mime_type = 'image/webp'),
  bytes_size integer NOT NULL CHECK (bytes_size > 0 AND bytes_size <= 184320),
  width integer NOT NULL CHECK (width > 0 AND width <= 960),
  height integer NOT NULL CHECK (height > 0 AND height <= 512),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT likify_media_assets_deleted_check
    CHECK ((status = 'deleted' AND deleted_at IS NOT NULL) OR (status = 'active' AND deleted_at IS NULL))
);

CREATE INDEX IF NOT EXISTS likify_media_assets_owner_idx
  ON likify_media_assets (owner_user_id, status, created_at DESC);

-- 2. Perfis públicos (cartão digital e página de links — quota 1 de cada por conta)
CREATE TABLE IF NOT EXISTS likify_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id text NOT NULL UNIQUE REFERENCES likify_public_ids (public_id) ON DELETE RESTRICT,
  owner_user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('card', 'bio')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'suspended', 'deleted')),
  current_revision_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  suspended_reason text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT likify_profiles_deleted_check
    CHECK ((status = 'deleted' AND deleted_at IS NOT NULL) OR (status <> 'deleted' AND deleted_at IS NULL))
);

-- Quota no banco: no máximo 1 cartão e 1 bio não excluídos por conta
CREATE UNIQUE INDEX IF NOT EXISTS likify_profiles_owner_kind_active_uniq
  ON likify_profiles (owner_user_id, kind)
  WHERE status <> 'deleted';

CREATE INDEX IF NOT EXISTS likify_profiles_owner_idx
  ON likify_profiles (owner_user_id, updated_at DESC);

DROP TRIGGER IF EXISTS trg_likify_profiles_updated_at ON likify_profiles;
CREATE TRIGGER trg_likify_profiles_updated_at
  BEFORE UPDATE ON likify_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Revisões imutáveis de perfil (append-only)
CREATE TABLE IF NOT EXISTS likify_profile_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES likify_profiles (id) ON DELETE RESTRICT,
  owner_user_id uuid NOT NULL,
  rev_number integer NOT NULL CHECK (rev_number >= 1),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  actor_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT likify_profile_revisions_uniq UNIQUE (profile_id, rev_number)
);

CREATE INDEX IF NOT EXISTS likify_profile_revisions_profile_idx
  ON likify_profile_revisions (profile_id, rev_number DESC);

CREATE INDEX IF NOT EXISTS likify_profile_revisions_owner_idx
  ON likify_profile_revisions (owner_user_id);

DROP TRIGGER IF EXISTS trg_likify_profile_revisions_immutable ON likify_profile_revisions;
CREATE TRIGGER trg_likify_profile_revisions_immutable
  BEFORE UPDATE OR DELETE ON likify_profile_revisions
  FOR EACH ROW EXECUTE FUNCTION prevent_profile_revision_mutation();

-- 4. Fila de denúncias / moderação (sem IP em texto puro)
CREATE TABLE IF NOT EXISTS likify_moderation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id text NOT NULL CHECK (public_id ~ '^[A-Za-z0-9_-]{4,64}$'),
  reason text NOT NULL CHECK (reason IN ('phishing', 'spam', 'impersonation', 'illegal', 'other')),
  details text NOT NULL DEFAULT '' CHECK (char_length(details) <= 1000),
  reporter_ip_hash text NOT NULL CHECK (reporter_ip_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'actioned', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS likify_moderation_reports_rate_idx
  ON likify_moderation_reports (reporter_ip_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS likify_moderation_reports_status_idx
  ON likify_moderation_reports (status, created_at DESC);

-- 5. Expandir ações válidas de auditoria
ALTER TABLE likify_audit_events DROP CONSTRAINT IF EXISTS likify_audit_events_action_check;
ALTER TABLE likify_audit_events ADD CONSTRAINT likify_audit_events_action_check CHECK (action IN (
  'link_created',
  'destination_updated',
  'destination_restored',
  'link_paused',
  'link_reactivated',
  'link_suspended',
  'link_deleted',
  'profile_created',
  'profile_updated',
  'profile_paused',
  'profile_reactivated',
  'profile_suspended',
  'profile_deleted',
  'media_uploaded',
  'media_deleted',
  'report_submitted'
));

-- 6. Grants mínimos
GRANT SELECT, INSERT, UPDATE ON TABLE likify_media_assets TO likify_app;
GRANT SELECT, INSERT, UPDATE ON TABLE likify_profiles TO likify_app;
GRANT SELECT, INSERT ON TABLE likify_profile_revisions TO likify_app;

GRANT SELECT ON TABLE likify_media_assets, likify_profiles, likify_profile_revisions TO likify_resolver;
GRANT SELECT, INSERT ON TABLE likify_moderation_reports TO likify_resolver;

-- 7. ENABLE + FORCE ROW LEVEL SECURITY
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'likify_media_assets',
    'likify_profiles',
    'likify_profile_revisions'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', v_table);

    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', v_table || '_owner_policy', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL TO likify_app '
      'USING (owner_user_id = (SELECT NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid)) '
      'WITH CHECK (owner_user_id = (SELECT NULLIF(current_setting(''app.current_user_id'', true), '''')::uuid))',
      v_table || '_owner_policy',
      v_table
    );
  END LOOP;

  DROP POLICY IF EXISTS likify_media_assets_resolver_read ON likify_media_assets;
  CREATE POLICY likify_media_assets_resolver_read ON likify_media_assets
    FOR SELECT TO likify_resolver USING (true);

  DROP POLICY IF EXISTS likify_profiles_resolver_read ON likify_profiles;
  CREATE POLICY likify_profiles_resolver_read ON likify_profiles
    FOR SELECT TO likify_resolver USING (true);

  DROP POLICY IF EXISTS likify_profile_revisions_resolver_read ON likify_profile_revisions;
  CREATE POLICY likify_profile_revisions_resolver_read ON likify_profile_revisions
    FOR SELECT TO likify_resolver USING (true);

  ALTER TABLE likify_moderation_reports ENABLE ROW LEVEL SECURITY;
  ALTER TABLE likify_moderation_reports FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE likify_moderation_reports FROM PUBLIC;

  DROP POLICY IF EXISTS likify_moderation_reports_resolver_rw ON likify_moderation_reports;
  CREATE POLICY likify_moderation_reports_resolver_rw ON likify_moderation_reports
    FOR ALL TO likify_resolver USING (true) WITH CHECK (true);
END;
$$;
