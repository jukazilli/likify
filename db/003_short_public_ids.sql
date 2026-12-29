-- Likify | Migration 003: Amplia likify_public_ids.public_id para suportar IDs curtos Base62 (8+ caracteres)
-- Mantém 100% de retrocompatibilidade com IDs existentes de 22 caracteres e preserva tombstones irreversíveis.
-- Sem BEGIN/COMMIT explícito: executada em transação atômica por scripts/db-cli.mjs.

DO $$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = current_schema()
       AND t.relname = 'likify_public_ids'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%public_id%'
       AND pg_get_constraintdef(c.oid) NOT ILIKE '%deleted_at%'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.likify_public_ids DROP CONSTRAINT IF EXISTS %I',
      current_schema(),
      v_constraint.conname
    );
  END LOOP;

  ALTER TABLE likify_public_ids
    ADD CONSTRAINT likify_public_ids_public_id_check
    CHECK (public_id ~ '^[A-Za-z0-9_-]{8,32}$');
END;
$$;
