-- Likify | Rollback de 002_likify_profiles_media_moderation.sql
-- ATENÇÃO: remove tabelas de perfis, mídia e denúncias. Use apenas em rollback controlado.

DROP TABLE IF EXISTS likify_moderation_reports;
DROP TABLE IF EXISTS likify_profile_revisions;
DROP TABLE IF EXISTS likify_profiles;
DROP TABLE IF EXISTS likify_media_assets;
DROP FUNCTION IF EXISTS prevent_profile_revision_mutation();

ALTER TABLE likify_audit_events DROP CONSTRAINT IF EXISTS likify_audit_events_action_check;
ALTER TABLE likify_audit_events ADD CONSTRAINT likify_audit_events_action_check CHECK (action IN (
  'link_created',
  'destination_updated',
  'destination_restored',
  'link_paused',
  'link_reactivated',
  'link_suspended',
  'link_deleted'
));
