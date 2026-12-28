-- Likify | Rollback de 001_likify_dynamic_links.sql
-- ATENÇÃO: remove todas as tabelas de QR dinâmicos e métricas do Likify. Use apenas em rollback controlado.

DROP TABLE IF EXISTS likify_daily_metrics;
DROP TABLE IF EXISTS likify_audit_events;
DROP TABLE IF EXISTS likify_link_revisions;
DROP TABLE IF EXISTS likify_dynamic_links;
DROP TABLE IF EXISTS likify_public_ids;
DROP FUNCTION IF EXISTS prevent_link_revision_mutation();
DROP FUNCTION IF EXISTS prevent_public_id_reuse();
DROP FUNCTION IF EXISTS set_updated_at();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'likify_app') THEN
    REVOKE ALL ON SCHEMA public FROM likify_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'likify_resolver') THEN
    REVOKE ALL ON SCHEMA public FROM likify_resolver;
  END IF;
END;
$$;
