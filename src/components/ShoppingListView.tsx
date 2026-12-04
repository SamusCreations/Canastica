import React, { useRef, useState } from 'react';
import { tr } from '../lib/i18n';
import { Select } from './ui/Select';
import { DndContext, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import {
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Share2,
  ShoppingCart,
  Sparkles,
  ClipboardPaste,
  GripVertical,
  Trash2,
  Wand2,
} from 'lucide-react';
import { Button, TextInput } from './ui/Form';
import {
  describeAiQuota,
  MAX_SHOPPING_TEXT_CHARS,
  parseShoppingInputLocally,
  parseShoppingInputWithAI,
} from '../services/geminiAndSupabaseService';
import { askNotificationPermission, enqueueAiRequest, removeAiQueueEntry, withAiTimeout } from '../lib/aiQueue';
import { useAiQuota } from '../lib/useAiQuota';
import { buildStoreSuggestions, suggestedStoreFor } from '../lib/storeSuggestion';
import {
  AutoCrossOffSummary,
  GroceryCategory,
  Household,
  Purchase,
  RestockPrediction,
  ShoppingListItem,
} from '../types/grocery';
import { formatCurrency, translateCategory } from '../utils/formatters';
import { buildPriceComparisons, indexComparisons } from '../lib/priceComparison';
import { Avatar } from './Avatar';

interface ShoppingListViewProps {
  household: Household;
  householdId: string;
  items: ShoppingListItem[];
  purchases: Purchase[];
  predictions: RestockPrediction[];
  autoCrossOffSummary: AutoCrossOffSummary | null;
  onAddParsedItems: (
    parsed: {
      name: string;
      canonicalName: string;
      category: GroceryCategory;
      quantity: number;
      unit: string;
      isPredicted?: boolean;
      predictedReason?: string;
      store?: string;
    }[]
  ) => void;
  onToggleItem: (id: string) => void;
  onSetStore: (id: string, store: string | undefined) => void;
  onDeleteItem: (id: string) => void;
  onClearChecked: () => void;
  onUndoAutoCrossOff: () => void;
  onOpenScanner: () => void;
  /** Opens the preview sheet for a pasted / shared list */
  onOpenSupermarketMode?: () => void;
  onShareList?: () => void;
}

const EXAMPLE_NL_INPUTS = {
  es: ['2 litros de leche, pan integral y detergente en Palí', '1.5 kg de pollo, 1 kg de aguacate y 500 g de café', '12 huevos y 2 kg de arroz'],
  en: ['2 liters of milk, bread and detergent', '1.5 kg chicken, 1 kg avocado and 500 g coffee', '12 eggs and 2 kg rice'],
};

export const ShoppingListView: React.FC<ShoppingListViewProps> = ({
  household,
  householdId,
  items,
  purchases,
  predictions,
  autoCrossOffSummary,
  onAddParsedItems,
  onToggleItem,
  onSetStore,
  onDeleteItem,
  onClearChecked,
  onUndoAutoCrossOff,
  onOpenScanner,
  onOpenSupermarketMode,
  onShareList,
}) => {
  const [nlInput, setNlInput] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const lang = household.language;
  const aiQuota = useAiQuota();
  const aiAvailable = !aiQuota || aiQuota.exempt || aiQuota.remaining > 0;

  // Text the AI could not handle in time: the user picks the queue or manual entry
  const [stalled, setStalled] = useState<{ text: string; reason: 'slow' | 'down' } | null>(null);
  const [queuedNotice, setQueuedNotice] = useState('');
  const lateParseRef = useRef<{ text: string; queueId: string | null; waiting: boolean } | null>(null);

  const addParsed = (items: ReturnType<typeof parseShoppingInputLocally>, fromInput: boolean) => {
    if (items.length === 0) return;
    onAddParsedItems(items);
    if (fromInput) setNlInput('');
  };

  // Add without AI: the text is split by commas/lines on this device, instantly
  const handleAddWithoutAi = () => {
    const text = nlInput.trim();
    if (!text) return;
    addParsed(parseShoppingInputLocally(text), true);
  };

  // Paste whatever is on the clipboard into the box (to review before adding)
  const [pasteError, setPasteError] = useState('');
  const handlePaste = async () => {
    setPasteError('');
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return setPasteError(tr('No hay texto en el portapapeles.', 'There is no text on the clipboard.'));
      setNlInput((prev) => (prev.trim() ? `${prev.trim()}, ${text}` : text).slice(0, MAX_SHOPPING_TEXT_CHARS));
      document.getElementById('shopping-add')?.focus();
    } catch {
      setPasteError(tr('Tu navegador no dejó leer el portapapeles. Mantén presionada la caja y elige Pegar.', 'Your browser blocked the clipboard. Long-press the box and choose Paste.'));
    }
  };

  const handleParseAndAdd = async (e?: React.FormEvent, overrideText?: string) => {
    if (e) e.preventDefault();
    const text = (overrideText ?? nlInput).trim();
    if (!text) return;
    const language = lang === 'en' ? 'en' : 'es';

    setIsParsing(true);
    setStalled(null);
    setQueuedNotice('');
    try {
      const timed = await withAiTimeout(parseShoppingInputWithAI(text, language));
      if (timed.timedOut) {
        const pending = { text, queueId: null as string | null, waiting: true };
        lateParseRef.current = pending;
        setStalled({ text, reason: 'slow' });
        timed.late.then((items) => {
          if (!items) return;
          const result = items.length > 0 ? items : parseShoppingInputLocally(text);
          if (pending.queueId) {
            // Answered after all: add it now and drop it from the queue
            removeAiQueueEntry(pending.queueId);
            onAddParsedItems(result);
          } else if (pending.waiting && lateParseRef.current === pending) {
            lateParseRef.current = null;
            setStalled(null);
            addParsed(result, !overrideText);
          }
        });
        return;
      }
      if (timed.value === null) {
        setStalled({ text, reason: 'down' });
        return;
      }
      addParsed(timed.value.length > 0 ? timed.value : parseShoppingInputLocally(text), !overrideText);
    } finally {
      setIsParsing(false);
    }
  };

  const handleQueueStalled = () => {
    if (!stalled) return;
    const entry = enqueueAiRequest({
      kind: 'shopping',
      householdId,
      text: stalled.text,
      language: lang === 'en' ? 'en' : 'es',
    });
    if (lateParseRef.current) {
      lateParseRef.current.queueId = entry?.id ?? null;
      lateParseRef.current.waiting = false;
    }
    setStalled(null);
    if (!entry) {
      setQueuedNotice(tr('Cola llena. Agrégalo a mano o intenta luego.', 'Queue is full. Add it by hand or try later.'));
      return;
    }
    askNotificationPermission();
    setNlInput('');
    setQueuedNotice(tr('En cola: se agregará cuando la IA responda.', 'Queued: it will be added when the AI answers.'));
  };

  const handleManualStalled = () => {
    if (!stalled) return;
    if (lateParseRef.current) lateParseRef.current.waiting = false;
    lateParseRef.current = null;
    addParsed(parseShoppingInputLocally(stalled.text), true);
    setStalled(null);
  };

  const pendingItems = items.filter((i) => !i.isChecked);
  const checkedItems = items.filter((i) => i.isChecked);

  const aisleOrderMap = new Map(
    household.categories.map((c) => [c.name, c.aisleOrder])
  );
  const categoryColorMap = new Map(
    household.categories.map((c) => [c.name, c.color])
  );

  // Group by place of purchase: the one the user chose, else the most common one in past receipts
  const storeSuggestions = React.useMemo(() => buildStoreSuggestions(purchases), [purchases]);
  // "Más barato en Palí (₡2.350/kg)" hints, from the household's own receipts
  const cheaperIndex = React.useMemo(() => indexComparisons(buildPriceComparisons(purchases)), [purchases]);
  const NO_STORE = '';
  const effectiveStore = (item: ShoppingListItem) =>
    item.store || suggestedStoreFor(storeSuggestions, item) || NO_STORE;

  const groupedByStore = new Map<string, ShoppingListItem[]>();
  for (const item of pendingItems) {
    const store = effectiveStore(item);
    const list = groupedByStore.get(store) || [];
    list.push(item);
    groupedByStore.set(store, list);
  }
  for (const list of groupedByStore.values()) {
    list.sort(
      (a, b) => (aisleOrderMap.get(a.category) || 99) - (aisleOrderMap.get(b.category) || 99)
    );
  }

  // Stores with more items first; items without a place go last
  const sortedStores = Array.from(groupedByStore.keys()).sort((a, b) => {
    if (a === NO_STORE) return 1;
    if (b === NO_STORE) return -1;
    return (groupedByStore.get(b)?.length || 0) - (groupedByStore.get(a)?.length || 0);
  });

  const storeOptions = Array.from(
    new Set([
      ...household.supermarkets.map((st) => st.name),
      ...items.map((it) => it.store).filter((st): st is string => Boolean(st)),
      ...storeSuggestions.values(),
    ])
  ).sort((a, b) => a.localeCompare(b));
  const storeColorMap = new Map(household.supermarkets.map((st) => [st.name, st.color]));
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Mouse drags after a small move; touch after a short press, so scrolling still works
  const dndSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Phones: press the ⠿ handle for a moment; the handle blocks scrolling so the drag is not cancelled
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 12 } })
  );

  const handleStoreChange = (item: ShoppingListItem, value: string) => {
    if (value === '__other__') {
      const typed = window.prompt(tr('¿Dónde lo vas a comprar?', 'Where will you buy it?'), item.store ?? '');
      if (typed !== null) onSetStore(item.id, typed);
      return;
    }
    onSetStore(item.id, value || undefined);
  };

  const activeCanonicalSet = new Set(
    pendingItems.map((i) => (i.canonicalName || i.name).toLowerCase())
  );
  const smartSuggestions = predictions.filter(
    (p) => !activeCanonicalSet.has(p.canonicalName.toLowerCase())
  );

  return (
    <div className="stagger space-y-3.5">
      {/* Compact Natural Language Input Bar */}
      <div className="liquid-glass rounded-xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg liquid-lens-btn flex items-center justify-center text-white shrink-0">
              <Wand2 className="w-3.5 h-3.5" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs lg:text-sm font-bold uppercase tracking-wider">
                {tr('Agregar escribiendo', 'Type to add')}
              </h2>
              <span className="text-[11px] lg:text-sm text-[var(--text-muted)] hidden md:inline">
                — {tr('varios productos y dónde comprarlos', 'several items and where to buy them')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
          {onShareList && (
            <button
              onClick={onShareList}
              className="liquid-glass-subtle liquid-glass-interactive px-3 py-1 rounded-lg text-xs lg:text-sm font-bold text-avocado-600 dark:text-avocado-400 flex items-center gap-1.5"
            >
              <Share2 className="w-3.5 h-3.5" />
              {tr('Compartir', 'Share')}
            </button>
          )}          
          <button
            onClick={onOpenScanner}
            className="liquid-glass-subtle liquid-glass-interactive px-3 py-1 rounded-lg text-xs lg:text-sm font-bold text-avocado-600 dark:text-avocado-400 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="sm:hidden">{tr('Escanear', 'Scan')}</span>
            <span className="hidden sm:inline">{tr('Escanear factura', 'Scan receipt')}</span>
          </button>
          </div>
        </div>

        <form onSubmit={(e) => handleParseAndAdd(e)} className="flex flex-wrap sm:flex-nowrap gap-2">
          <label htmlFor="shopping-add" className="sr-only">
            {tr('Agregar a la lista', 'Add to the list')}
          </label>
          <div className="relative flex-1 min-w-0">
            <Plus className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-avocado-600 dark:text-avocado-400" />
            <TextInput
              id="shopping-add"
              type="text"
              value={nlInput}
              maxLength={MAX_SHOPPING_TEXT_CHARS}
              onChange={(e) => setNlInput(e.target.value)}
              placeholder={tr('Agregar: 2 L de leche, pan y detergente', 'Add: 2 L milk, bread and detergent')}
              enterKeyHint="send"
              autoComplete="off"
              className="pl-11 pr-24 !min-h-11"
            />
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-8 px-2 rounded-lg text-xs font-bold flex items-center gap-1 text-avocado-700 dark:text-avocado-300 hover:bg-[var(--glass-bg-hover)]"
              aria-label={tr('Pegar del portapapeles', 'Paste from clipboard')}
            >
              <ClipboardPaste className="w-4 h-4" /> {tr('Pegar', 'Paste')}
            </button>
          </div>
          <div className="flex gap-2 w-full sm:w-auto">
            <Button
              type="button"
              size="md"
              variant="secondary"
              disabled={isParsing || !nlInput.trim()}
              onClick={handleAddWithoutAi}
              className="flex-1 sm:flex-none shrink-0 px-4"
            >
              <Plus className="w-4 h-4" /> {tr('Sin IA', 'No AI')}
            </Button>
            <Button type="submit" size="md" disabled={isParsing || !nlInput.trim()} className="flex-1 sm:flex-none shrink-0 px-4">
              {isParsing ? <Loader2 className="w-5 h-5 animate-spin" /> : <Wand2 className="w-4 h-4" />}
              {isParsing ? tr('Leyendo…', 'Reading…') : tr('Con IA', 'With AI')}
            </Button>
          </div>
        </form>
        {pasteError && <p className="text-xs lg:text-sm font-semibold text-amber-700 dark:text-amber-300">{pasteError}</p>}

        {stalled && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
            <p className="text-xs lg:text-sm font-semibold flex items-center gap-1.5 text-amber-800 dark:text-amber-200">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              {stalled.reason === 'slow' ? tr('La IA está tardando mucho.', 'The AI is taking too long.') : tr('La IA no está disponible ahora.', 'The AI is not available right now.')}
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={handleQueueStalled}
                className="liquid-lens-btn px-3 py-1.5 rounded-lg text-xs lg:text-sm font-bold"
              >
                {tr('Dejar en cola', 'Queue it')}
              </button>
              <button
                type="button"
                onClick={handleManualStalled}
                className="liquid-glass-subtle liquid-glass-interactive px-3 py-1.5 rounded-lg text-xs lg:text-sm font-bold"
              >
                {tr('Agregar sin IA', 'Add without AI')}
              </button>
            </div>
          </div>
        )}


        {queuedNotice && (
          <p className="text-[11px] lg:text-sm font-semibold text-emerald-700 dark:text-emerald-300">{queuedNotice}</p>
        )}

        {aiQuota && !aiQuota.exempt && (
          <p className={`text-[11px] lg:text-sm ${aiAvailable ? 'text-[var(--text-muted)]' : 'text-amber-700 dark:text-amber-300 font-semibold'}`}>
            {describeAiQuota(aiQuota)}
            {!aiAvailable && ` ${tr('Mientras tanto, la lista se separa por comas sin IA.', 'Meanwhile the list is split by commas, without AI.')}`}
          </p>
        )}

        <div className="hidden sm:flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] lg:text-xs lg:text-sm font-bold uppercase tracking-wider text-[var(--text-muted)]">
            {tr('Ejemplos:', 'Examples:')}
          </span>
          {EXAMPLE_NL_INPUTS[household.language === 'en' ? 'en' : 'es'].map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => {
                setNlInput(sample);
                handleParseAndAdd(undefined, sample);
              }}
              className="text-[11px] lg:text-sm px-2 py-0.5 rounded-md liquid-glass-subtle liquid-glass-interactive text-[var(--text-secondary)]"
            >
              “{sample}”
            </button>
          ))}
        </div>
      </div>

      {onOpenSupermarketMode && pendingItems.length > 0 && (
        <button
          onClick={onOpenSupermarketMode}
          className="w-full min-h-[52px] rounded-xl liquid-lens-btn text-sm font-bold flex items-center justify-center gap-2"
        >
          <ShoppingCart className="w-5 h-5" /> {tr('Modo súper', 'Store mode')}
        </button>
      )}

      {/* Auto-Cross-Off Summary Banner */}
      {autoCrossOffSummary && (
        <div className="liquid-glass rounded-xl p-3 border border-emerald-500/40 bg-emerald-500/10 animate-spring-in space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div className="text-xs lg:text-sm">
                <strong className="text-emerald-700 dark:text-emerald-300">
                  {tr('Tachado automático', 'Auto check-off')} ({autoCrossOffSummary.supermarket}):
                </strong>{' '}
                {tr('Tachados:', 'Checked off:')} <strong>{autoCrossOffSummary.crossedOffItems.length}</strong> ·{' '}
                {tr('Pendientes:', 'Pending:')} <strong>{autoCrossOffSummary.pendingCount}</strong>
              </div>
            </div>

            <button
              onClick={onUndoAutoCrossOff}
              className="px-3 py-1 rounded-lg liquid-glass liquid-glass-interactive text-[11px] lg:text-sm font-bold flex items-center gap-1 shrink-0"
            >
              <RotateCcw className="w-3 h-3 text-amber-500" />
              {tr('Deshacer', 'Undo')}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {autoCrossOffSummary.crossedOffItems.map((match) => (
              <div
                key={match.shoppingListItemId}
                className="liquid-glass-subtle rounded-lg px-2.5 py-1.5 text-[11px] lg:text-sm flex items-center justify-between gap-2"
              >
                <span className="line-through text-[var(--text-muted)] truncate">
                  {match.shoppingListName}
                </span>
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold truncate">
                  ↔ {match.matchedReceiptItemName}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact AI Smart Suggestions Strip */}
      {smartSuggestions.length > 0 && (
        <div className="liquid-glass rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <h3 className="text-[11px] lg:text-sm font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                <span className="sm:hidden">{tr('Sugerencias', 'Suggestions')}</span>
                <span className="hidden sm:inline">{tr('Se acaba pronto', 'Running out soon')}</span>
              </h3>
            </div>
            <span className="hidden sm:inline text-[10px] lg:text-xs lg:text-sm text-[var(--text-muted)]">{tr('Toca para añadir', 'Tap to add')}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {smartSuggestions.slice(0, 4).map((sug) => (
              <div
                key={sug.canonicalName}
                className="liquid-glass-subtle rounded-lg px-3 py-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-xs lg:text-sm truncate">{sug.canonicalName}</span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold shrink-0">
                      ~{Math.round(sug.estimatedDaysRemaining)}d
                    </span>
                  </div>
                  <p className="text-[10px] lg:text-xs lg:text-sm text-[var(--text-muted)] truncate">
                    {sug.weightedDailyRate} {sug.baseUnit}/{tr('día', 'day')}
                  </p>
                </div>
                <button
                  onClick={() =>
                    onAddParsedItems([
                      {
                        name: sug.canonicalName,
                        canonicalName: sug.canonicalName,
                        category: sug.category,
                        quantity: 1,
                        unit: sug.lastPurchaseDisplayQty,
                        isPredicted: true,
                        predictedReason: `Sugerido IA (~${Math.round(sug.estimatedDaysRemaining)}d restantes)`,
                      },
                    ])
                  }
                  className="px-2.5 py-1 rounded-md bg-avocado-500/12 hover:bg-avocado-500/20 text-avocado-700 dark:text-avocado-300 text-[11px] lg:text-sm font-bold flex items-center gap-1 shrink-0 transition"
                >
                  <Plus className="w-3 h-3" /> {tr('Añadir', 'Add')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active Shopping List Grouped by Place of Purchase. Items can be dragged to another store. */}
      <DndContext
        sensors={dndSensors}
        onDragStart={(e) => setDraggingId(String(e.active.id))}
        onDragCancel={() => setDraggingId(null)}
        onDragEnd={(e) => {
          setDraggingId(null);
          const target = e.over ? String(e.over.id) : null;
          if (target === null) return;
          const item = pendingItems.find((i) => i.id === e.active.id);
          if (!item) return;
          const toStore = target.slice('store:'.length);
          if (toStore === effectiveStore(item)) return;
          onSetStore(item.id, toStore || undefined);
        }}
      >
      {pendingItems.length > 0 && (
        <p className="px-1 pt-1 text-xs lg:text-sm text-[var(--text-muted)]">
          {tr('Arrastra un producto desde ⠿ para cambiarlo de tienda.', 'Drag an item by ⠿ to move it to another store.')}
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-[repeat(auto-fit,minmax(340px,1fr))] xl:grid-cols-[repeat(auto-fit,minmax(400px,1fr))] gap-3 lg:gap-4">
        {sortedStores.map((store) => {
          const storeItems = groupedByStore.get(store) || [];
          const color = storeColorMap.get(store) || (store ? '#4f7f27' : '#94a3b8');

          return (
            <StoreDropZone key={store || 'none'} id={`store:${store}`} active={draggingId !== null}>
              <div className="flex items-center justify-between border-b border-[var(--glass-border)] pb-1.5 lg:pb-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <MapPin className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0" style={{ color }} />
                  <h3 className="text-xs lg:text-sm font-bold truncate">
                    {store || (lang === 'en' ? 'No store yet' : 'Sin lugar definido')}
                  </h3>
                </div>
                <span className="text-[11px] lg:text-xs lg:text-sm font-bold text-[var(--text-muted)]">
                  {storeItems.length}
                </span>
              </div>

              <div className="space-y-1.5 lg:space-y-2">
                {storeItems.map((item) => {
                  const creator = household.members.find((m) => m.id === item.createdBy);
                  const suggested = item.store ? undefined : suggestedStoreFor(storeSuggestions, item);
                  return (
                    <DraggableItem
                      key={item.id}
                      id={item.id}
                      label={`${tr('Mover', 'Move')} ${item.name}`}
                      className="liquid-glass-subtle rounded-lg px-2.5 py-2 lg:px-3 lg:py-2.5 flex items-center justify-between gap-2 group"
                    >
                      <div className="flex items-center gap-2 lg:gap-2.5 min-w-0 flex-1">
                        <button
                          onClick={() => onToggleItem(item.id)}
                          className="w-5 h-5 lg:w-6 lg:h-6 rounded border-2 border-avocado-500/60 hover:bg-avocado-500/20 flex items-center justify-center transition shrink-0"
                          aria-label={`Tachar ${item.name}`}
                        >
                          <Check className="w-3 h-3 opacity-0 group-hover:opacity-60 text-avocado-600" />
                        </button>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: categoryColorMap.get(item.category) || '#4f7f27' }}
                              title={translateCategory(item.category, lang)}
                            />
                            <span className="text-xs lg:text-[15px] font-semibold truncate">{item.name}</span>
                            <span className="text-[10px] lg:text-xs lg:text-sm px-1 py-0.2 rounded bg-slate-500/10 font-mono shrink-0">
                              {item.quantity} {item.unit}
                            </span>
                            {item.isPredicted && (
                              <span
                                className="text-[9px] font-bold px-1 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0"
                                title={item.predictedReason || tr('Sugerido', 'Suggested')}
                              >
                                {tr('IA', 'AI')}
                              </span>
                            )}
                          </div>
                          <label className="mt-0.5 flex items-center gap-1 text-[10px] lg:text-xs lg:text-sm text-[var(--text-muted)]">
                            <MapPin className="w-2.5 h-2.5 shrink-0" />
                            <Select
                              variant="inline"
                              value={item.store ?? ''}
                              onValueChange={(v) => handleStoreChange(item, v)}
                              className="max-w-[9rem] lg:max-w-[14rem] text-[10px] lg:text-xs lg:text-sm font-normal"
                              aria-label={`${tr('Lugar de compra de', 'Where to buy')} ${item.name}`}
                              options={[
                                { value: '', label: suggested ? `${suggested} (${tr('más común', 'usual')})` : tr('Elegir lugar…', 'Pick a store…') },
                                ...storeOptions.map((st) => ({ value: st, label: st })),
                                { value: '__other__', label: tr('Otro…', 'Other…') },
                              ]}
                            />
                          </label>
                          {(() => {
                            const comp = cheaperIndex.get((item.canonicalName || item.name).trim().toLowerCase());
                            if (!comp || comp.spreadPct < 3) return null;
                            return (
                              <p className="mt-0.5 text-[10px] lg:text-xs lg:text-sm font-semibold text-emerald-700 dark:text-emerald-300 truncate">
                                {tr('Más barato en', 'Cheaper at')} {comp.cheapest.store} ({formatCurrency(comp.cheapest.avgPrice, household.currency)}/{comp.unitLabel})
                              </p>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {creator && (
                          <Avatar name={creator.name} src={creator.avatarUrl} color={creator.accentColor} className="w-4 h-4 lg:w-6 lg:h-6" />
                        )}
                        <button
                          onClick={() => onDeleteItem(item.id)}
                          className="p-1 rounded opacity-50 hover:opacity-100 hover:bg-rose-500/15 text-rose-500 transition"
                          aria-label={`${tr('Eliminar', 'Delete')} ${item.name}`}
                        >
                          <Trash2 className="w-3 h-3 lg:w-4 lg:h-4" />
                        </button>
                      </div>
                    </DraggableItem>
                  );
                })}
              </div>
            </StoreDropZone>
          );
        })}
        {/* While dragging: drop targets for stores that have no items yet */}
        {draggingId !== null &&
          storeOptions
            .filter((st) => !groupedByStore.has(st))
            .slice(0, 4)
            .map((st) => (
              <StoreDropZone key={`empty-${st}`} id={`store:${st}`} active>
                <p className="text-sm font-semibold flex items-center gap-1.5">
                  <MapPin className="w-4 h-4" /> {st}
                </p>
                <p className="text-xs lg:text-sm text-[var(--text-muted)]">{tr('Suelta aquí', 'Drop here')}</p>
              </StoreDropZone>
            ))}
      </div>
      </DndContext>

      {/* Checked / Crossed-Off Items Section */}
      {checkedItems.length > 0 && (
        <div className="liquid-glass rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] lg:text-sm font-bold uppercase tracking-wider flex items-center gap-1.5 text-[var(--text-secondary)]">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              {tr('Tachados', 'Checked off')} ({checkedItems.length})
            </h3>
            <button
              onClick={onClearChecked}
              className="text-[11px] lg:text-sm text-rose-600 dark:text-rose-400 hover:underline font-bold"
            >
              {tr('Limpiar tachados', 'Clear checked')}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {checkedItems.map((item) => (
              <div
                key={item.id}
                onClick={() => onToggleItem(item.id)}
                className="liquid-glass-subtle liquid-glass-interactive rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-3.5 h-3.5 rounded bg-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                    <Check className="w-2.5 h-2.5" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] lg:text-sm line-through text-[var(--text-muted)] block truncate">
                      {item.name} ({item.quantity} {item.unit})
                    </span>
                    {item.matchedReceiptItemName && (
                      <span className="text-[10px] lg:text-xs lg:text-sm text-emerald-600 dark:text-emerald-400 block truncate font-medium">
                        ↔ {item.matchedReceiptItemName}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/** A store group that accepts dropped items. */
const StoreDropZone: React.FC<{ id: string; active: boolean; children: React.ReactNode }> = ({ id, active, children }) => {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`liquid-glass rounded-xl p-3 lg:p-4 space-y-2.5 transition ${
        isOver ? 'ring-2 ring-avocado-500 bg-avocado-500/5' : active ? 'ring-1 ring-avocado-500/40' : ''
      }`}
    >
      {children}
    </div>
  );
};

/** A list row that can be dragged by its handle to another store. */
const DraggableItem: React.FC<{ id: string; label: string; className: string; children: React.ReactNode }> = ({
  id,
  label,
  className,
  children,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      className={`${className} ${isDragging ? 'relative z-50 shadow-xl ring-2 ring-avocado-500' : ''}`}
    >
      <button
        type="button"
        {...listeners}
        {...attributes}
        aria-label={label}
        className="touch-none select-none cursor-grab active:cursor-grabbing -ml-1 p-2 sm:p-1 rounded text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)] shrink-0"
      >
        <GripVertical className="w-4 h-4" />
      </button>
      {children}
    </div>
  );
};
