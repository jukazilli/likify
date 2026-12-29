-- Likify | Rollback Migration 003 (reverte apenas se não houver public_id < 16 chars)
ALTER TABLE likify_public_ids DROP CONSTRAINT IF EXISTS likify_public_ids_public_id_check;
ALTER TABLE likify_public_ids
  ADD CONSTRAINT likify_public_ids_public_id_check
  CHECK (public_id ~ '^[A-Za-z0-9_-]{16,32}$');
