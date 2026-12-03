import React, { useCallback, useEffect, useState } from 'react';
import { getAppLanguage, tr } from '../lib/i18n';
import { Select } from './ui/Select';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Copy, Link2, Loader2, Power, Share2 } from 'lucide-react';
import { Sheet } from './ui/Sheet';
import {
  createSharedLink,
  isLinkUsable,
  LinkExpiry,
  listAsText,
  listSharedLinks,
  SharedLink,
  sharedLinkUrl,
  updateSharedLink,
} from '../services/sharedListService';
import type { ShoppingListItem } from '../types/grocery';

interface ShareListSheetProps {
  sb: SupabaseClient;
  userId: string;
  householdId: string;
  householdName: string;
  items: ShoppingListItem[];
  onToast: (text: string, kind?: 'error' | 'success') => void;
  onClose: () => void;
}

type Perms = { canCheck: boolean; canAdd: boolean; canDelete: boolean };

const PERM_LABELS: { key: keyof Perms; label: string }[] = [
  { key: 'canCheck', label: tr('Tachar productos', 'Check off items') },
  { key: 'canAdd', label: tr('Añadir productos', 'Add items') },
  { key: 'canDelete', label: tr('Eliminar productos', 'Delete items') },
];

const dateFormat = () => new Intl.DateTimeFormat(getAppLanguage() === 'en' ? 'en-US' : 'es-CR', { dateStyle: 'medium', timeStyle: 'short' });

function PermBoxes({ value, onChange, disabled }: { value: Perms; onChange: (p: Perms) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1">
      {PERM_LABELS.map(({ key, label }) => (
        <label key={key} className="flex items-center gap-2.5 min-h-[40px] text-sm font-medium">
          <input
            type="checkbox"
            checked={value[key]}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
            className="w-5 h-5 accent-[#4f7f27]"
          />
          {label}
        </label>
      ))}
    </div>
  );
}

/** "Compartir lista": create links with permissions for people outside the household and manage them. */
export const ShareListSheet: React.FC<ShareListSheetProps> = ({ sb, userId, householdId, householdName, items, onToast, onClose }) => {
  const [links, setLinks] = useState<SharedLink[] | null>(null);
  const [perms, setPerms] = useState<Perms>({ canCheck: false, canAdd: false, canDelete: false });
  const [expiry, setExpiry] = useState<LinkExpiry>('7d');
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(() => {
    listSharedLinks(sb, householdId)
      .then(setLinks)
      .catch(() => {
        setLinks([]);
        onToast(tr('No se pudieron cargar los enlaces.', 'Links could not be loaded.'));
      });
  }, [sb, householdId, onToast]);

  useEffect(refresh, [refresh]);

  const share = async (link: SharedLink) => {
    const url = sharedLinkUrl(link.token);
    const text = listAsText(householdName, items, url);
    if (navigator.share) {
      try {
        await navigator.share({ title: `${tr('Lista de compras', 'Shopping list')} · ${householdName}`, text });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    await copy(text, tr('Lista y enlace copiados', 'List and link copied'));
  };

  const copy = async (text: string, okText = tr('Enlace copiado', 'Link copied')) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(okText, 'success');
    } catch {
      window.prompt(tr('Copia el enlace:', 'Copy the link:'), text);
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      const link = await createSharedLink(sb, householdId, userId, perms, expiry);
      setLinks((prev) => [link, ...(prev ?? [])]);
      await share(link);
    } catch {
      onToast(tr('No se pudo crear el enlace.', 'The link could not be created.'));
    } finally {
      setCreating(false);
    }
  };

  const patchLink = (link: SharedLink, patch: Partial<SharedLink>) => {
    setLinks((prev) => (prev ?? []).map((l) => (l.id === link.id ? { ...l, ...patch } : l)));
    updateSharedLink(sb, link.id, patch).catch(() => {
      onToast(tr('No se guardó el cambio del enlace.', 'The link change was not saved.'));
      refresh();
    });
  };

  const activeLinks = (links ?? []).filter(isLinkUsable);

  return (
    <Sheet onClose={onClose} title={tr('Compartir lista', 'Share list')} icon={<Share2 className="w-5 h-5" />} size="sm" zIndex="z-[70]" subtitle={tr('Envía el enlace por donde quieras. No necesitan cuenta.', 'Send the link anywhere. No account needed.')}>
      <div className="space-y-4">
        <section className="liquid-glass-subtle rounded-2xl p-3 space-y-2">
          <p className="text-sm font-bold">{tr('Enlace nuevo', 'New link')}</p>
          <p className="text-xs text-[var(--text-muted)]">
            {tr('Siempre pueden ver la lista. Elige qué más pueden hacer:', 'They can always see the list. Choose what else they can do:')}
          </p>
          <PermBoxes value={perms} onChange={setPerms} />
          <label className="flex items-center gap-2 text-sm">
            <span className="text-[var(--text-muted)]">{tr('Vence:', 'Expires:')}</span>
            <Select
              size="sm"
              className="flex-1 font-semibold"
              value={expiry}
              onValueChange={(v) => setExpiry(v as LinkExpiry)}
              options={[
                { value: '24h', label: tr('En 24 horas', 'In 24 hours') },
                { value: '7d', label: tr('En 7 días', 'In 7 days') },
                { value: 'never', label: tr('Nunca', 'Never') },
              ]}
            />
          </label>
          <button
            onClick={() => void handleCreate()}
            disabled={creating}
            className="w-full min-h-[48px] rounded-xl liquid-lens-btn text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />} {tr('Crear y compartir', 'Create and share')}
          </button>
        </section>

        <section className="space-y-2">
          <p className="text-sm font-bold">{tr('Enlaces activos', 'Active links')}</p>
          {links === null && <Loader2 className="w-5 h-5 animate-spin mx-auto text-[var(--text-muted)]" />}
          {links && activeLinks.length === 0 && <p className="text-xs text-[var(--text-muted)]">{tr('No hay enlaces activos.', 'No active links.')}</p>}
          {activeLinks.map((link) => (
            <div key={link.id} className="liquid-glass-subtle rounded-2xl p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate flex-1">{sharedLinkUrl(link.token).replace(/^https?:\/\//, '')}</span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                {link.expiresAt ? `${tr('Vence el', 'Expires')} ${dateFormat().format(new Date(link.expiresAt))}` : tr('No vence', 'Never expires')}
              </p>
              <PermBoxes value={link} onChange={(p) => patchLink(link, p)} />
              <div className="grid grid-cols-3 gap-2">
                <button
                  onClick={() => void share(link)}
                  className="min-h-[40px] rounded-lg liquid-glass liquid-glass-interactive text-xs font-bold flex items-center justify-center gap-1"
                >
                  <Share2 className="w-3.5 h-3.5" /> {tr('Enviar', 'Send')}
                </button>
                <button
                  onClick={() => void copy(sharedLinkUrl(link.token))}
                  className="min-h-[40px] rounded-lg liquid-glass liquid-glass-interactive text-xs font-bold flex items-center justify-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" /> {tr('Copiar', 'Copy')}
                </button>
                <button
                  onClick={() => patchLink(link, { isActive: false })}
                  className="min-h-[40px] rounded-lg text-xs font-bold flex items-center justify-center gap-1 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                >
                  <Power className="w-3.5 h-3.5" /> {tr('Desactivar', 'Turn off')}
                </button>
              </div>
            </div>
          ))}
        </section>
      </div>
    </Sheet>
  );
};
