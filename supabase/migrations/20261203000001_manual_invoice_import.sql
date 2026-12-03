-- ============================================================================
-- Digital invoices imported by hand from the app (XML / Hacienda response / PDF).
-- Members may add rows already "imported" by them, and upload the files to the
-- household folder of the private inbound-invoices bucket. Email rows are still
-- created only by the Edge Function.
-- ============================================================================

DROP POLICY IF EXISTS "Members import digital invoices" ON public.inbound_invoices;
CREATE POLICY "Members import digital invoices"
  ON public.inbound_invoices FOR INSERT
  WITH CHECK (
    public.is_household_member(household_id)
    AND sender = 'manual'
    AND status = 'imported'
  );

DROP POLICY IF EXISTS "Household members can upload inbound invoice files" ON storage.objects;
CREATE POLICY "Household members can upload inbound invoice files"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'inbound-invoices'
    AND public.is_household_member((storage.foldername(name))[1]::uuid)
  );

DROP POLICY IF EXISTS "Household members can replace inbound invoice files" ON storage.objects;
CREATE POLICY "Household members can replace inbound invoice files"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'inbound-invoices'
    AND public.is_household_member((storage.foldername(name))[1]::uuid)
  );

DROP POLICY IF EXISTS "Household members can delete inbound invoice files" ON storage.objects;
CREATE POLICY "Household members can delete inbound invoice files"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'inbound-invoices'
    AND public.is_household_member((storage.foldername(name))[1]::uuid)
  );
