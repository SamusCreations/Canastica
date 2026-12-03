-- ============================================================================
-- Purchases of any kind (not only groceries): hardware, technology, clothing…
-- ============================================================================

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS purchase_type TEXT NOT NULL DEFAULT 'super';

ALTER TABLE public.purchases DROP CONSTRAINT IF EXISTS purchases_purchase_type_check;
ALTER TABLE public.purchases
  ADD CONSTRAINT purchases_purchase_type_check CHECK (
    purchase_type IN ('super', 'ferreteria', 'tecnologia', 'ropa', 'farmacia', 'hogar', 'mascotas', 'restaurante', 'servicios', 'otro')
  );
