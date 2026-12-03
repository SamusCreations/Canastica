import React, { useEffect, useState } from 'react';
import { tr } from '../lib/i18n';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Crown, Home, Loader2, LogOut, Trash2, UserX } from 'lucide-react';
import { AccountDeletionPlan, deleteAccount, previewAccountDeletion } from '../services/accountService';
import { Sheet } from './ui/Sheet';
import { Button, Field, TextInput } from './ui/Form';

const CONFIRM_WORD = 'ELIMINAR';

interface DeleteAccountSheetProps {
  sb: SupabaseClient;
  onClose: () => void;
  /** Called after the account is gone (sign out locally and go back to the login) */
  onDeleted: () => void;
}

/** Explains what happens to each household, then deletes the account after typing ELIMINAR. */
export const DeleteAccountSheet: React.FC<DeleteAccountSheetProps> = ({ sb, onClose, onDeleted }) => {
  const [plans, setPlans] = useState<AccountDeletionPlan[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    previewAccountDeletion(sb)
      .then((p) => active && setPlans(p))
      .catch(() => active && setLoadError(true));
    return () => {
      active = false;
    };
  }, [sb]);

  const word = tr(CONFIRM_WORD, 'DELETE');
  const ready = typed.trim().toUpperCase() === word && !busy && !loadError;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(sb, CONFIRM_WORD);
      onDeleted();
    } catch {
      setError(tr('No pudimos eliminar la cuenta. Intenta de nuevo en un momento.', 'We could not delete the account. Try again in a moment.'));
      setBusy(false);
    }
  };

  return (
    <Sheet
      onClose={busy ? () => undefined : onClose}
      title={tr('Eliminar cuenta', 'Delete account')}
      subtitle={tr('No se puede deshacer', 'It cannot be undone')}
      icon={<UserX className="w-5 h-5" />}
      size="sm"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" size="lg" onClick={onClose} disabled={busy}>
            {tr('Cancelar', 'Cancel')}
          </Button>
          <Button size="lg" className="!bg-coral-500 hover:!bg-coral-400" disabled={!ready} onClick={() => void submit()}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} {tr('Eliminar mi cuenta', 'Delete my account')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-[var(--text-secondary)]">
          {tr('Se borran tu perfil, tus dispositivos y tus preferencias. En cada hogar pasa esto:', 'Your profile, devices and preferences are deleted. In each household:')}
        </p>

        {!plans && !loadError && (
          <div className="py-6 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-avocado-600" />
          </div>
        )}
        {loadError && (
          <p className="text-sm text-coral-500" role="alert">
            {tr('No pudimos revisar tus hogares. Cierra y vuelve a intentarlo.', 'We could not check your households. Close and try again.')}
          </p>
        )}
        {plans && plans.length === 0 && <p className="text-sm text-[var(--text-muted)]">{tr('No perteneces a ningún hogar.', 'You are not in any household.')}</p>}
        {plans && plans.length > 0 && (
          <ul className="space-y-2 stagger">
            {plans.map((p) => (
              <li key={p.householdId} className="rounded-xl bg-[var(--glass-bg-subtle)] p-3 flex items-start gap-3">
                <span
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    p.outcome === 'delete-household'
                      ? 'bg-coral-500/10 text-coral-500'
                      : 'bg-avocado-100 text-avocado-700 dark:bg-avocado-500/15 dark:text-avocado-300'
                  }`}
                >
                  {p.outcome === 'delete-household' ? (
                    <Home className="w-4 h-4" />
                  ) : p.outcome === 'transfer-admin' ? (
                    <Crown className="w-4 h-4" />
                  ) : (
                    <LogOut className="w-4 h-4" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold truncate">{p.householdName}</span>
                  <span className="block text-sm text-[var(--text-muted)]">
                    {p.outcome === 'delete-household'
                      ? tr('Eres el único miembro: se borra el hogar con todas sus compras y archivos.', 'You are the only member: the household is deleted with all its purchases and files.')
                      : p.outcome === 'transfer-admin'
                        ? tr(`${p.newAdminName ?? 'Otro miembro'} queda como administrador. Tus compras se conservan.`, `${p.newAdminName ?? 'Another member'} becomes admin. Your purchases stay.`)
                        : tr('Sales del hogar. Tus compras se conservan.', 'You leave the household. Your purchases stay.')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}

        <Field label={tr(`Escribe ${CONFIRM_WORD} para confirmar`, `Type ${word} to confirm`)} error={error ?? undefined}>
          {(id) => (
            <TextInput
              id={id}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              placeholder={word}
              disabled={busy}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
            />
          )}
        </Field>
      </div>
    </Sheet>
  );
};
