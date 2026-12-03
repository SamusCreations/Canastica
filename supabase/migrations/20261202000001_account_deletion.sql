-- ============================================================================
-- Account deletion (Edge Function `account`).
-- A deleted user's rows in households that keep going must survive: the columns
-- that pointed to their profile become NULL instead of blocking the delete.
-- ============================================================================

DO $$
DECLARE
  target RECORD;
  fk_name TEXT;
BEGIN
  FOR target IN
    SELECT * FROM (VALUES
      ('purchases', 'created_by'),
      ('purchase_items', 'created_by'),
      ('shopping_list_items', 'created_by'),
      ('shopping_list_items', 'checked_by'),
      ('pantry_items', 'added_by'),
      ('expense_settlements', 'from_member_id'),
      ('expense_settlements', 'to_member_id')
    ) AS t(tbl, col)
  LOOP
    -- Current foreign key on that column (its name may differ between projects)
    SELECT con.conname INTO fk_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = ANY (con.conkey)
    WHERE con.contype = 'f'
      AND nsp.nspname = 'public'
      AND rel.relname = target.tbl
      AND att.attname = target.col
    LIMIT 1;

    IF fk_name IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', target.tbl, fk_name);
    END IF;

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', target.tbl, target.col);
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.profiles(id) ON DELETE SET NULL',
      target.tbl,
      target.tbl || '_' || target.col || '_fkey',
      target.col
    );
  END LOOP;
END;
$$;

-- Settlements require amount > 0 only; a settlement with a deleted side keeps its amount and note.
