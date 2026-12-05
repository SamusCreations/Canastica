import React, { useState } from 'react';
import { CheckCircle2, Clock, ListChecks, Loader2, Maximize2, PencilLine, RotateCcw, Sparkles, X } from 'lucide-react';
import type { AiQueueEntry } from '../lib/aiQueue';
import { removeAiQueueEntry } from '../lib/aiQueue';
import { openFileViewer } from '../lib/fileViewer';
import { getAppLanguage, tr } from '../lib/i18n';
import { Sheet } from './ui/Sheet';
import { Button } from './ui/Form';

interface AiQueueSheetProps {
  entries: AiQueueEntry[];
  onReview: (entry: AiQueueEntry) => void;
  onRetry: (entry: AiQueueEntry) => Promise<void>;
  onManual: (entry: AiQueueEntry) => void;
  onClose: () => void;
}

/** Everything waiting for the AI on this device: see the exact photo it will read, review or cancel. */
export const AiQueueSheet: React.FC<AiQueueSheetProps> = ({ entries, onReview, onRetry, onManual, onClose }) => {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  // The device's own time zone, written out so it never reads as another day or hour
  const time = new Intl.DateTimeFormat(getAppLanguage() === 'en' ? 'en-US' : 'es-CR', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });

  return (
    <Sheet onClose={onClose} title={tr('Cola de la IA', 'AI queue')} subtitle={tr('Se procesa sola cuando la IA responde', 'It runs on its own when the AI answers')} icon={<Sparkles className="w-5 h-5" />} size="md">
      {entries.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--text-muted)]">{tr('No hay nada en cola.', 'Nothing is queued.')}</p>
      ) : (
        <ul className="space-y-3 list-enter">
          {entries.map((e) => {
            const ready = e.status === 'ready';
            return (
              <li key={e.id} className="card p-3 flex gap-3">
                {e.kind === 'receipt' ? (
                  <button
                    type="button"
                    onClick={() => openFileViewer({ url: e.dataUrl, name: tr('Foto para la IA', 'Photo for the AI') + '.jpg' })}
                    className="relative w-20 h-28 shrink-0 overflow-hidden rounded-lg bg-white border border-[var(--glass-border)]"
                    title={tr('Ver la foto que recibe la IA', 'See the photo the AI gets')}
                  >
                    <img src={e.dataUrl} alt="" className="w-full h-full object-cover object-top" />
                    <span className="absolute right-1 bottom-1 w-6 h-6 rounded-full bg-black/55 text-white flex items-center justify-center">
                      <Maximize2 className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ) : (
                  <span className="w-20 h-20 shrink-0 rounded-lg bg-[var(--glass-bg-subtle)] flex items-center justify-center text-avocado-600">
                    <ListChecks className="w-7 h-7" />
                  </span>
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="font-semibold">{e.kind === 'receipt' ? tr('Factura', 'Receipt') : tr('Lista de compras', 'Shopping list')}</p>
                  {e.kind === 'shopping' && <p className="text-sm text-[var(--text-secondary)] line-clamp-2">“{e.text}”</p>}
                  <p className={`text-xs font-semibold flex items-center gap-1 ${ready ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                    {ready ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                    {ready ? tr('Lista para revisar', 'Ready to review') : tr('Esperando a la IA', 'Waiting for the AI')}
                    {!ready && e.attempts > 0 && ` · ${e.attempts} ${tr('intentos', 'tries')}`}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">{time.format(new Date(e.createdAt))}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {ready && e.kind === 'receipt' && (
                      <Button size="sm" onClick={() => onReview(e)}>
                        {tr('Revisar', 'Review')}
                      </Button>
                    )}
                    {!ready && (
                      <Button
                        size="sm"
                        variant="soft"
                        disabled={retryingId === e.id}
                        onClick={() => {
                          setRetryingId(e.id);
                          void onRetry(e).finally(() => setRetryingId(null));
                        }}
                      >
                        {retryingId === e.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                        {tr('Reintentar', 'Retry')}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => onManual(e)}>
                      <PencilLine className="w-4 h-4" /> {tr('A mano', 'By hand')}
                    </Button>
                    {confirmId === e.id ? (
                      <>
                        <Button size="sm" className="!bg-coral-500 hover:!bg-coral-400" onClick={() => removeAiQueueEntry(e.id)}>
                          {tr('Sí, cancelar', 'Yes, cancel')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                          {tr('No', 'No')}
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="danger" onClick={() => setConfirmId(e.id)}>
                        <X className="w-4 h-4" /> {tr('Cancelar', 'Cancel')}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
};
