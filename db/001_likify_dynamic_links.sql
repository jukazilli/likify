-- Likify | Migration 001: Fundação de QR Codes dinâmicos, links curtos, tombstones e métricas
-- Identidade e sessões permanecem exclusivamente no account.satortenet.com (SATORTENET_APP_CONTRACT v1.0).
-- Nenhuma tabela de usuários, senhas ou pagamentos é criada no Likify.
-- Sem BEGIN/COMMIT explícito: executada em transação atômica por scripts/db-cli.mjs.

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION prevent_public_id_reuse()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Exclusão física de likify_public_ids é proibida (tombstone permanente).'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'tombstone' AND NEW.status <> 'tombstone' THEN
    RAISE EXCEPTION 'Um public_id em tombstone não pode ser reativado.'
      USING ERRCODE = '23514';
  END IF;
  IF OLD.public_id <> NEW.public_id OR OLD.entity_id <> NEW.entity_id OR OLD.entity_kind <> NEW.entity_kind THEN
    RAISE EXCEPTION 'Identidade de likify_public_ids é imutável.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION prevent_link_revision_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Revisões de link são imutáveis (append-only).'
    USING ERRCODE = '23514';
END;
$$;

-- 1. Registro global de identificadores públicos (garante não-reciclagem eterna via tombstone sem PII)
CREATE TABLE IF NOT EXISTS likify_public_ids (
  public_id text PRIMARY KEY CHECK (public_id ~ '^[A-Za-z0-9_-]{16,32}$'),
  entity_kind text NOT NULL CHECK (entity_kind IN ('dynamic_link', 'card', 'bio')),
  entity_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'tombstone')),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT likify_public_ids_deleted_check
    CHECK ((status = 'tombstone' AND deleted_at IS NOT NULL) OR (status = 'active' AND deleted_at IS NULL))
);

CREATE INDEX IF NOT EXISTS likify_public_ids_owner_idx
  ON likify_public_ids (owner_user_id);

DROP TRIGGER IF EXISTS trg_likify_public_ids_immutable ON likify_public_ids;
CREATE TRIGGER trg_likify_public_ids_immutable
  BEFORE UPDATE OR DELETE ON likify_public_ids
  FOR EACH ROW EXECUTE FUNCTION prevent_public_id_reuse();

-- 2. Entidade unificada de QR Code dinâmico e link curto
CREATE TABLE IF NOT EXISTS likify_dynamic_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id text NOT NULL UNIQUE REFERENCES likify_public_ids (public_id) ON DELETE RESTRICT,
  owner_user_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'suspended', 'deleted')),
  current_revision_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  qr_color text NOT NULL DEFAULT '#141b2d'
    CHECK (qr_color IN ('#141b2d', '#4f46e5', '#136c52', '#803d24')),
  suspended_reason text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 300),
  idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT likify_dynamic_links_deleted_check
    CHECK ((status = 'deleted' AND deleted_at IS NOT NULL) OR (status <> 'deleted' AND deleted_at IS NULL))
);

CREATE INDEX IF NOT EXISTS likify_dynamic_links_owner_status_idx
  ON likify_dynamic_links (owner_user_id, status, updated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS likify_dynamic_links_owner_idempotency_uniq
  ON likify_dynamic_links (owner_user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_likify_dynamic_links_updated_at ON likify_dynamic_links;
CREATE TRIGGER trg_likify_dynamic_links_updated_at
  BEFORE UPDATE ON likify_dynamic_links
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. Revisões imutáveis de destino (append-only; rollback cria nova revisão)
CREATE TABLE IF NOT EXISTS likify_link_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES likify_dynamic_links (id) ON DELETE RESTRICT,
  owner_user_id uuid NOT NULL,
  rev_number integer NOT NULL CHECK (rev_number >= 1),
  dest_type text NOT NULL CHECK (dest_type IN ('url', 'text', 'whatsapp', 'card', 'bio')),
  dest_payload jsonb NOT NULL CHECK (jsonb_typeof(dest_payload) = 'object'),
  actor_user_id uuid NOT NULL,
  idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT likify_link_revisions_link_rev_uniq UNIQUE (link_id, rev_number)
);

CREATE INDEX IF NOT EXISTS likify_link_revisions_link_created_idx
  ON likify_link_revisions (link_id, rev_number DESC);

CREATE INDEX IF NOT EXISTS likify_link_revisions_owner_idx
  ON likify_link_revisions (owner_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS likify_link_revisions_idempotency_uniq
  ON likify_link_revisions (owner_user_id, link_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_likify_link_revisions_immutable ON likify_link_revisions;
CREATE TRIGGER trg_likify_link_revisions_immutable
  BEFORE UPDATE OR DELETE ON likify_link_revisions
  FOR EACH ROW EXECUTE FUNCTION prevent_link_revision_mutation();

-- 4. Auditoria append-only (sem PII, URLs completas sensíveis ou tokens)
CREATE TABLE IF NOT EXISTS likify_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL,
  entity_id uuid NOT NULL,
  actor_user_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN (
    'link_created',
    'destination_updated',
    'destination_restored',
    'link_paused',
    'link_reactivated',
    'link_suspended',
    'link_deleted'
  )),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS likify_audit_events_owner_idx
  ON likify_audit_events (owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS likify_audit_events_entity_idx
  ON likify_audit_events (entity_id, created_at DESC);

-- 5. Métricas diárias agregadas (sem IP, cookies ou identificadores pessoais)
CREATE TABLE IF NOT EXISTS likify_daily_metrics (
  entity_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  metric_date date NOT NULL,
  hits_count bigint NOT NULL DEFAULT 0 CHECK (hits_count >= 0),
  PRIMARY KEY (entity_id, revision_id, metric_date)
);

CREATE INDEX IF NOT EXISTS likify_daily_metrics_owner_date_idx
  ON likify_daily_metrics (owner_user_id, metric_date DESC);

-- 6. Roles de runtime restritas (NOBYPASSRLS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'likify_app') THEN
    CREATE ROLE likify_app NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'likify_resolver') THEN
    CREATE ROLE likify_resolver NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;

  EXECUTE format('GRANT likify_app TO %I', current_user);
  EXECUTE format('GRANT likify_resolver TO %I', current_user);

  GRANT USAGE ON SCHEMA public TO likify_app, likify_resolver;

  -- likify_app: gestão isolada por owner_user_id via FORCE RLS
  GRANT SELECT, INSERT, UPDATE ON TABLE likify_public_ids TO likify_app;
  GRANT SELECT, INSERT, UPDATE ON TABLE likify_dynamic_links TO likify_app;
  GRANT SELECT, INSERT ON TABLE likify_link_revisions TO likify_app;
  GRANT SELECT, INSERT ON TABLE likify_audit_events TO likify_app;
  GRANT SELECT ON TABLE likify_daily_metrics TO likify_app;

  -- likify_resolver: leitura pública de resolução + agregação de métricas apenas
  GRANT SELECT ON TABLE likify_public_ids, likify_dynamic_links, likify_link_revisions TO likify_resolver;
  GRANT SELECT, INSERT, UPDATE ON TABLE likify_daily_metrics TO likify_resolver;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE EXCEPTION 'Permissão insuficiente para configurar roles likify_app/likify_resolver.';
END;
$$;

-- 7. ENABLE + FORCE ROW LEVEL SECURITY em todas as tabelas
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'likify_public_ids',
    'likify_dynamic_links',
    'likify_link_revisions',
    'likify_audit_events',
    'likify_daily_metrics'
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

  -- Políticas restritas da role pública likify_resolver
  DROP POLICY IF EXISTS likify_public_ids_resolver_read ON likify_public_ids;
  CREATE POLICY likify_public_ids_resolver_read ON likify_public_ids
    FOR SELECT TO likify_resolver USING (true);

  DROP POLICY IF EXISTS likify_dynamic_links_resolver_read ON likify_dynamic_links;
  CREATE POLICY likify_dynamic_links_resolver_read ON likify_dynamic_links
    FOR SELECT TO likify_resolver USING (true);

  DROP POLICY IF EXISTS likify_link_revisions_resolver_read ON likify_link_revisions;
  CREATE POLICY likify_link_revisions_resolver_read ON likify_link_revisions
    FOR SELECT TO likify_resolver USING (true);

  DROP POLICY IF EXISTS likify_daily_metrics_resolver_rw ON likify_daily_metrics;
  CREATE POLICY likify_daily_metrics_resolver_rw ON likify_daily_metrics
    FOR ALL TO likify_resolver USING (true) WITH CHECK (true);
END;
$$;
