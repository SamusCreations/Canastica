// ============================================================================
// Account actions handled by the Edge Function `account` (needs the service role).
// ============================================================================
import type { SupabaseClient } from '@supabase/supabase-js';

export interface AccountDeletionPlan {
  householdId: string;
  householdName: string;
  /** delete-household: you are the only member · transfer-admin: someone else becomes admin · leave */
  outcome: 'delete-household' | 'transfer-admin' | 'leave';
  newAdminName?: string;
}

export async function previewAccountDeletion(sb: SupabaseClient): Promise<AccountDeletionPlan[]> {
  const { data, error } = await sb.functions.invoke('account', { body: { action: 'delete-preview' } });
  if (error || !data?.plans) throw new Error('preview_failed');
  return data.plans as AccountDeletionPlan[];
}

/** Deletes the signed-in user's account. `confirm` must be the word the user typed ("ELIMINAR"). */
export async function deleteAccount(sb: SupabaseClient, confirm: string): Promise<void> {
  const { data, error } = await sb.functions.invoke('account', { body: { action: 'delete', confirm } });
  if (error || !data?.deleted) throw new Error('delete_failed');
}
