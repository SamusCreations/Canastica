import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  House,
  LayoutGrid,
  ListChecks,
  Loader2,
  MessageSquareWarning,
  Moon,
  Package,
  RefreshCw,
  ScanLine,
  Settings,
  ShoppingCart,
  Sparkles,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { SettingsView, SettingsSectionId } from './components/SettingsView';
import { Sheet } from './components/ui/Sheet';
import { FileViewerRoot } from './components/FileViewer';
import { AiQueueSheet } from './components/AiQueueSheet';
import { openFileViewer } from './lib/fileViewer';
import { openReportProblem } from './lib/reportProblem';
import { primeAppLanguage, setAppLanguage, tr } from './lib/i18n';
import { standardizeQuantity } from './lib/units';
import type { ThemePref } from './App';
import { AIAssistantDrawer } from './components/AIAssistantDrawer';
import { AnalyticsAndPricesView } from './components/AnalyticsAndPricesView';
import { Avatar } from './components/Avatar';
import { DashboardView } from './components/DashboardView';
import { HouseholdAndSplitsView } from './components/HouseholdAndSplitsView';
import { PantryView } from './components/PantryView';
import { ReceiptDetailModal } from './components/ReceiptDetailModal';
import { ReceiptScannerModal } from './components/ReceiptScannerModal';
import { RestockPredictionView } from './components/RestockPredictionView';
import { ShoppingListView } from './components/ShoppingListView';
import {
  getIsoDaysFromNow,
  INITIAL_HOUSEHOLD,
  INITIAL_NOTIFICATIONS,
  INITIAL_PANTRY,
  INITIAL_PURCHASES,
  INITIAL_SETTLEMENTS,
  INITIAL_SHOPPING_LIST,
} from './data/seedHousehold';
import { calculateRestockPredictions, normalizeReceiptProduct } from './lib/restockEngine';
import {
  matchPurchasedItemsToShoppingList,
  notifySettlementByEmail,
  parseShoppingInputLocally,
  parseShoppingInputWithAI,
  scanReceiptImageWithAI,
  type ScannedReceiptResult,
} from './services/geminiAndSupabaseService';
import {
  getAiQueue,
  loadAiQueue,
  notifyAiQueue,
  removeAiQueueEntry,
  subscribeAiQueue,
  updateAiQueueEntry,
  type AiQueueEntry,
} from './lib/aiQueue';
import { useBackClose } from './lib/backNavigation';
import {
  describeSupabaseError,
  HouseholdMembership,
  insertNotification,
  deletePantryItems,
  insertPantryItems,
  insertPurchase,
  deletePurchase,
  updatePurchase,
  insertSettlement,
  fetchHouseholdActivity,
  uploadSettlementEvidence,
  loadHouseholdSnapshot,
  markNotificationsRead,
  newId,
  saveFeedbackMultiplier,
  setPurchaseItemShared,
  syncRestockPredictions,
  updateHouseholdSettings,
  updateMemberRole,
  updatePantryItems,
  updateShoppingItems,
  updateSupermarkets,
} from './services/householdRepository';
import {
  AutoCrossOffSummary,
  BaseUnit,
  CurrencyCode,
  ExpenseSettlement,
  GroceryCategory,
  GROCERY_CATEGORIES,
  Household,
  HouseholdNotification,
  LanguageCode,
  PantryItem,
  Purchase,
  ShoppingListItem,
  SupermarketStore,
  UserRole,
} from './types/grocery';
import {
  DEMO_REFERENCE_DATE,
  getCurrentMonthPrefix,
  getTodayIso,
  monthName,
  setReferenceDate,
} from './utils/dates';
import { devLog } from './lib/devConsole';
import { setReportScreenContext } from './lib/appContext';
import { formatCurrency } from './utils/formatters';
import { BrandMark } from './components/BrandLogo';
import {
  enqueueOfflineOp,
  flushOfflineQueue,
  getOfflineQueue,
  isNetworkError,
  loadSnapshot,
  OfflineOp,
  runOfflineOp,
  saveSnapshot,
  subscribeOfflineQueue,
} from './lib/offlineSync';
import { notifyListAdded } from './lib/pushNotifications';
import { SupermarketMode } from './components/SupermarketMode';
import { ShareListSheet } from './components/ShareListSheet';
import { PriceAlertsCard } from './components/PriceAlertsCard';
import { InboundInvoicesCard } from './components/InboundInvoicesCard';
import { EmailInvoicesSheet } from './components/EmailInvoicesSheet';
import {
  canAutoImport,
  claimInboundForImport,
  inboundInvoiceForPurchase,
  inboundFiles,
  invoiceAlreadyRegistered,
  saveDigitalInvoice,
  type DigitalInvoiceBundle,
  inboundFileUrl,
  InboundFile,
  isHaciendaRejected,
  missingText,
  getMailbox,
  INBOUND_DOMAIN,
  InboundInvoice,
  InvoiceMailbox,
  listInboundInvoices,
  loadInboundScan,
  purchaseFromScan,
  setInboundStatus,
} from './services/inboundInvoicesService';

const INBOUND_QUEUE_PREFIX = 'inbound:';
import { computePriceAlerts, DEFAULT_PRICE_ALERT_THRESHOLD, PriceAlert } from './lib/priceAlerts';
import {
  insertPriceAlerts,
  loadPriceAlertState,
  markPriceAlertsSeen,
  mutePriceAlerts,
  notifyPriceAlerts,
} from './services/priceAlertsService';

// A list-originated pantry entry counts as the same product for this long after it was checked off
const LIST_TO_RECEIPT_WINDOW_DAYS = 30;

/** Pantry entry for a shopping list item the user checked off; shares the item's id. */
function pantryEntryFromListItem(item: ShoppingListItem, memberId: string): PantryItem {
  const norm = normalizeReceiptProduct(item.name);
  const unit = item.unit.trim().toLowerCase();
  let baseUnit: BaseUnit = norm.baseUnit;
  let baseQuantity = item.quantity;
  if (/^(l|lt|litros?)$/.test(unit)) [baseUnit, baseQuantity] = ['ml', item.quantity * 1000];
  else if (unit === 'ml') baseUnit = 'ml';
  else if (/^(kg|kilos?)$/.test(unit)) [baseUnit, baseQuantity] = ['g', item.quantity * 1000];
  else if (/^(g|gramos?)$/.test(unit)) baseUnit = 'g';
  else baseUnit = 'units';
  const today = getTodayIso();
  return {
    id: item.id,
    name: item.name,
    canonicalName: item.canonicalName || norm.canonicalName,
    category: item.category,
    storageLocation: norm.storageLocation,
    quantityLabel: `${item.quantity} ${item.unit}`,
    baseQuantity,
    baseUnit,
    remainingPercentage: 100,
    purchasedDate: today,
    estimatedExpiryDate: getIsoDaysFromNow(norm.shelfLifeDays, today),
    status: 'available',
    addedBy: memberId,
    fromShoppingList: true,
  };
}

/** The list-originated pantry entry a receipt product should replace, if any. */
function findListPantryEntry(
  pantry: PantryItem[],
  receiptEntry: PantryItem,
  alreadyReplaced: Set<string>
): PantryItem | undefined {
  const names = new Set(
    [receiptEntry.canonicalName, receiptEntry.name].map((n) => n.trim().toLowerCase()).filter(Boolean)
  );
  const oldest = getIsoDaysFromNow(-LIST_TO_RECEIPT_WINDOW_DAYS, receiptEntry.purchasedDate);
  return pantry.find(
    (p) =>
      p.fromShoppingList &&
      !alreadyReplaced.has(p.id) &&
      p.purchasedDate >= oldest &&
      (names.has(p.canonicalName.trim().toLowerCase()) || names.has(p.name.trim().toLowerCase()))
  );
}

const DEMO_STATE_STORAGE_KEY = 'glasscart_household_state_crc_v2';
const PREFS_STORAGE_KEY = 'glasscart_view_prefs_v1';

type TabId = 'dashboard' | 'shopping-list' | 'restock-ai' | 'pantry' | 'analytics' | 'household' | 'settings';
const TAB_IDS: TabId[] = ['dashboard', 'shopping-list', 'restock-ai', 'pantry', 'analytics', 'household', 'settings'];

interface PersistedHouseholdState {
  household: Household;
  currentMemberId: string;
  purchases: Purchase[];
  shoppingList: ShoppingListItem[];
  pantry: PantryItem[];
  settlements: ExpenseSettlement[];
  notifications: HouseholdNotification[];
  feedbackMultipliers: Record<string, number>;
}

interface ViewPrefs {
  currency?: CurrencyCode;
  language?: LanguageCode;
}

function loadDemoState(): PersistedHouseholdState {
  try {
    const raw = localStorage.getItem(DEMO_STATE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        parsed.household &&
        Array.isArray(parsed.purchases) &&
        Array.isArray(parsed.household.supermarkets)
      ) {
        return parsed;
      }
    }
  } catch {
    // ignore storage read error
  }
  return {
    household: INITIAL_HOUSEHOLD,
    currentMemberId: 'mem-alex',
    purchases: INITIAL_PURCHASES,
    shoppingList: INITIAL_SHOPPING_LIST,
    pantry: INITIAL_PANTRY,
    settlements: INITIAL_SETTLEMENTS,
    notifications: INITIAL_NOTIFICATIONS,
    feedbackMultipliers: {},
  };
}

const EMPTY_HOUSEHOLD: Household = {
  ...INITIAL_HOUSEHOLD,
  id: '',
  name: '',
  inviteCode: '',
  members: [],
  supermarkets: [],
};

function emptyCloudState(userId: string): PersistedHouseholdState {
  return {
    household: EMPTY_HOUSEHOLD,
    currentMemberId: userId,
    purchases: [],
    shoppingList: [],
    pantry: [],
    settlements: [],
    notifications: [],
    feedbackMultipliers: {},
  };
}

function loadPrefs(): ViewPrefs {
  try {
    return JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

interface HouseholdWorkspaceProps {
  mode: 'demo' | 'cloud';
  sb: SupabaseClient | null;
  userId?: string;
  userEmail?: string;
  householdId?: string;
  memberships: HouseholdMembership[];
  theme: 'light' | 'dark';
  themePref: ThemePref;
  onSetThemePref: (t: ThemePref) => void;
  onToggleTheme: () => void;
  onSwitchHousehold: (householdId: string) => void;
  onJoinHousehold: (inviteCode: string) => Promise<string | null>;
  onSignOut: () => void;
  onExitDemo: () => void;
}

export function HouseholdWorkspace({
  mode,
  sb,
  userId = '',
  userEmail,
  householdId = '',
  memberships,
  theme,
  themePref,
  onSetThemePref,
  onToggleTheme,
  onSwitchHousehold,
  onJoinHousehold,
  onSignOut,
  onExitDemo,
}: HouseholdWorkspaceProps) {
  const isCloud = mode === 'cloud' && Boolean(sb);
  // The demo dataset is frozen around its own "today"; real households use the device date
  setReferenceDate(isCloud ? null : DEMO_REFERENCE_DATE);

  const initial = useMemo(
    () => (isCloud ? emptyCloudState(userId) : loadDemoState()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // Notifications open the app at /?tab=shopping-list etc.
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab') as TabId | null;
    if (!tab) return 'dashboard';
    params.delete('tab');
    const qs = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    return TAB_IDS.includes(tab) ? tab : 'dashboard';
  });

  // Core Household State
  const [baseHousehold, setHousehold] = useState<Household>(initial.household);
  const [demoMemberId, setCurrentMemberId] = useState<string>(initial.currentMemberId);
  const [purchases, setPurchases] = useState<Purchase[]>(initial.purchases);
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>(initial.shoppingList);
  const [pantry, setPantry] = useState<PantryItem[]>(initial.pantry);
  const [settlements, setSettlements] = useState<ExpenseSettlement[]>(initial.settlements);
  const [notifications, setNotifications] = useState<HouseholdNotification[]>(
    initial.notifications
  );
  const [feedbackMultipliers, setFeedbackMultipliers] = useState<Record<string, number>>(
    initial.feedbackMultipliers
  );

  // Per-device display preferences (currency / language) so members don't need admin rights
  const [prefs, setPrefs] = useState<ViewPrefs>(loadPrefs);
  const household = useMemo<Household>(
    () => ({
      ...baseHousehold,
      currency: prefs.currency ?? baseHousehold.currency,
      language: prefs.language ?? baseHousehold.language,
    }),
    [baseHousehold, prefs]
  );
  const updatePrefs = (patch: ViewPrefs) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const currentMemberId = isCloud ? userId : demoMemberId;

  // Cloud loading / sync state
  const [isLoading, setIsLoading] = useState(isCloud);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const pendingWritesRef = useRef(0);
  const reloadRequestedRef = useRef(false);
  const loadedOnceRef = useRef(false);
  const offlinePending = useSyncExternalStore(subscribeOfflineQueue, () => getOfflineQueue().length);

  // Modals & Drawers
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [inspectedPurchase, setInspectedPurchase] = useState<Purchase | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [queuedReview, setQueuedReview] = useState<{ id: string; dataUrl: string; result?: ScannedReceiptResult; manual?: boolean } | null>(null);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [assistantInitialPrompt, setAssistantInitialPrompt] = useState<string | null>(null);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId | null>(null);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [analyticsSubTab, setAnalyticsSubTab] = useState<'overview' | 'purchases'>('overview');
  const [isSupermarketMode, setIsSupermarketMode] = useState(false);
  const [isShareListOpen, setIsShareListOpen] = useState(false);
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>([]);
  const [priceAlertMutes, setPriceAlertMutes] = useState<string[]>([]);
  // Facturas por correo
  const [inboundInvoices, setInboundInvoices] = useState<InboundInvoice[]>([]);
  const [invoiceMailbox, setInvoiceMailbox] = useState<InvoiceMailbox | null>(null);
  const [isEmailInvoicesOpen, setIsEmailInvoicesOpen] = useState(false);
  const [inboundBusyId, setInboundBusyId] = useState<string | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const showToast = useCallback((text: string, kind: 'error' | 'success' = 'error') => {
    setToast({ kind, text });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  // Auto-Cross-Off Undo State
  const [autoCrossOffSummary, setAutoCrossOffSummary] = useState<AutoCrossOffSummary | null>(
    null
  );
  const [lastCrossedOffIds, setLastCrossedOffIds] = useState<string[]>([]);

  // Network status
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const broadcastRef = useRef<BroadcastChannel | null>(null);

  // ------------------------------------------------------------------------
  // Cloud: load snapshot, realtime subscription & write-through persistence
  // ------------------------------------------------------------------------

  const reload = useCallback(async () => {
    if (!isCloud || !sb || !householdId) return;
    if (pendingWritesRef.current > 0) {
      // Wait until our own writes land so a refresh can't show stale rows
      reloadRequestedRef.current = true;
      return;
    }
    setIsSyncing(true);
    const started = performance.now();
    try {
      // Changes made without signal go up first so the fresh snapshot already includes them
      if (getOfflineQueue().length > 0 && navigator.onLine) await flushOfflineQueue(sb);
      const [snap, alertState, inbound, mailbox] = await Promise.all([
        loadHouseholdSnapshot(sb, householdId),
        loadPriceAlertState(sb, householdId),
        INBOUND_DOMAIN ? listInboundInvoices(sb, householdId) : Promise.resolve([]),
        INBOUND_DOMAIN ? getMailbox(sb, householdId) : Promise.resolve(null),
      ]);
      saveSnapshot(householdId, snap);
      setPriceAlerts(alertState.alerts);
      setPriceAlertMutes(alertState.mutes);
      setInboundInvoices(inbound);
      setInvoiceMailbox(mailbox);
      devLog('success', 'Supabase', 'Datos del hogar cargados', {
        durationMs: Math.round(performance.now() - started),
        detail: {
          householdId,
          purchases: snap.purchases.length,
          shoppingList: snap.shoppingList.length,
          pantry: snap.pantry.length,
          latestPurchases: snap.purchases
            .slice(0, 5)
            .map((p) => ({ date: p.purchaseDate, store: p.supermarket, total: p.totalAmount })),
        },
      });
      setHousehold(snap.household);
      setPurchases(snap.purchases);
      setShoppingList(snap.shoppingList);
      setPantry(snap.pantry);
      setSettlements(snap.settlements);
      setNotifications(snap.notifications);
      setFeedbackMultipliers(snap.feedbackMultipliers);
      setLoadError(null);
    } catch (err) {
      // Without signal, open with the last copy saved on this device
      const offline = isNetworkError(err);
      const cached = offline && !loadedOnceRef.current ? loadSnapshot(householdId) : null;
      if (cached) {
        const snap = cached.snap;
        setHousehold(snap.household);
        setPurchases(snap.purchases);
        setShoppingList(snap.shoppingList);
        setPantry(snap.pantry);
        setSettlements(snap.settlements);
        setNotifications(snap.notifications);
        setFeedbackMultipliers(snap.feedbackMultipliers);
        setLoadError(null);
        devLog('warn', 'Sin conexión', 'Se abrió la copia guardada en este dispositivo', { detail: { savedAt: cached.savedAt } });
      } else if (!offline || !loadedOnceRef.current) {
        // Offline after the first load: keep showing what's on screen
        setLoadError(describeSupabaseError(err));
      }
    } finally {
      loadedOnceRef.current = true;
      setIsLoading(false);
      setIsSyncing(false);
    }
  }, [isCloud, sb, householdId]);

  useEffect(() => {
    // Initial fetch of the household snapshot from Supabase
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const persist = useCallback(
    (op: (client: SupabaseClient) => Promise<void>) => {
      if (!isCloud || !sb) return;
      pendingWritesRef.current += 1;
      const started = performance.now();
      op(sb)
        .then(() =>
          devLog('success', 'Supabase', 'Cambio guardado', {
            durationMs: Math.round(performance.now() - started),
          })
        )
        .catch((err) => {
          showToast(describeSupabaseError(err));
          // Re-sync with the server so the UI never shows a change that wasn't saved
          reloadRequestedRef.current = true;
        })
        .finally(() => {
          pendingWritesRef.current -= 1;
          if (pendingWritesRef.current === 0 && reloadRequestedRef.current) {
            reloadRequestedRef.current = false;
            void reload();
          }
        });
    },
    [isCloud, sb, reload, showToast]
  );

  /**
   * Shopping list / pantry writes that also work without signal: offline (or while older
   * offline changes are still waiting) they're queued in order and replayed later.
   */
  const persistOffline = useCallback(
    (ops: OfflineOp[]) => {
      if (!isCloud || !sb || ops.length === 0) return;
      if (!navigator.onLine || getOfflineQueue().length > 0) {
        ops.forEach(enqueueOfflineOp);
        if (navigator.onLine) void flushOfflineQueue(sb);
        return;
      }
      persist(async (client) => {
        for (let i = 0; i < ops.length; i++) {
          try {
            await runOfflineOp(client, ops[i]);
          } catch (err) {
            if (!isNetworkError(err)) throw err;
            ops.slice(i).forEach(enqueueOfflineOp);
            return;
          }
        }
      });
    },
    [isCloud, sb, persist]
  );

  useEffect(() => {
    if (!isCloud || !sb || !householdId) return;
    let timer: number | undefined;
    const scheduleReload = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void reload(), 450);
    };

    const tables = [
      'purchases',
      'purchase_items',
      'shopping_list_items',
      'pantry_items',
      'household_notifications',
      'household_members',
      'categories',
      'expense_settlements',
      'canonical_products',
    ];
    const channel = sb.channel(`glasscart-household-${householdId}`);
    tables.forEach((table) =>
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `household_id=eq.${householdId}` },
        scheduleReload
      )
    );
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'households', filter: `id=eq.${householdId}` },
      scheduleReload
    );
    // Supabase Realtime can't filter DELETE events, so listen to them unfiltered
    ['shopping_list_items', 'pantry_items', 'purchases'].forEach((table) =>
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, scheduleReload)
    );
    channel.subscribe((status, err) => {
      setRealtimeConnected(status === 'SUBSCRIBED');
      devLog(status === 'SUBSCRIBED' ? 'success' : 'warn', 'Tiempo real', status, {
        detail: err ? String(err) : undefined,
      });
    });

    // Catch up after the phone wakes the tab back up
    const onVisible = () => {
      if (document.visibilityState === 'visible') scheduleReload();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      void sb.removeChannel(channel);
    };
  }, [isCloud, sb, householdId, reload]);

  // ------------------------------------------------------------------------
  // Demo: local offline cache & cross-tab sync
  // ------------------------------------------------------------------------

  useEffect(() => {
    if (isCloud) return;
    const stateToSave: PersistedHouseholdState = {
      household: baseHousehold,
      currentMemberId: demoMemberId,
      purchases,
      shoppingList,
      pantry,
      settlements,
      notifications,
      feedbackMultipliers,
    };
    try {
      localStorage.setItem(DEMO_STATE_STORAGE_KEY, JSON.stringify(stateToSave));
    } catch {
      // ignore quota error
    }
  }, [
    isCloud,
    baseHousehold,
    demoMemberId,
    purchases,
    shoppingList,
    pantry,
    settlements,
    notifications,
    feedbackMultipliers,
  ]);

  // Cloud: keep this device's copy current (including changes made offline) so the app opens without signal
  useEffect(() => {
    if (!isCloud || isLoading || !householdId) return;
    const timer = window.setTimeout(
      () =>
        saveSnapshot(householdId, {
          household: baseHousehold,
          purchases,
          shoppingList,
          pantry,
          settlements,
          notifications,
          feedbackMultipliers,
        }),
      800
    );
    return () => window.clearTimeout(timer);
  }, [isCloud, isLoading, householdId, baseHousehold, purchases, shoppingList, pantry, settlements, notifications, feedbackMultipliers]);

  // Back online: upload queued changes, then refresh
  useEffect(() => {
    if (!isCloud || !sb) return;
    const onOnline = () => {
      void flushOfflineQueue(sb).then((n) => {
        if (n > 0) showToast(
          tr(
            `${n} ${n === 1 ? 'cambio subido' : 'cambios subidos'} al volver la conexión`,
            `${n} ${n === 1 ? 'change' : 'changes'} uploaded when back online`
          ),
          'success'
        );
        void reload();
      });
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [isCloud, sb, reload, showToast]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (!isCloud && 'BroadcastChannel' in window) {
      const bc = new BroadcastChannel('glasscart_realtime_sync');
      bc.onmessage = (ev) => {
        if (ev.data?.type === 'STATE_SYNC' && ev.data?.payload) {
          const p: PersistedHouseholdState = ev.data.payload;
          setHousehold(p.household);
          setPurchases(p.purchases);
          setShoppingList(p.shoppingList);
          setPantry(p.pantry);
          setSettlements(p.settlements);
          setNotifications(p.notifications);
          setFeedbackMultipliers(p.feedbackMultipliers);
        }
      };
      broadcastRef.current = bc;
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      broadcastRef.current?.close();
    };
  }, [isCloud]);

  // ------------------------------------------------------------------------
  // Derived data
  // ------------------------------------------------------------------------

  const { predictions, learningProducts } = useMemo(() => {
    // Restock only learns from groceries; hardware, clothes and gadgets aren't consumed on a cycle
    const groceryPurchases = purchases.map((p) => ({ ...p, items: p.items.filter((it) => GROCERY_CATEGORIES.has(it.category)) }));
    return calculateRestockPredictions(groceryPurchases, {
      lookbackMonths: household.restockLookbackMonths,
      alertThresholdDays: household.restockAlertDays,
      minPurchases: household.minPurchasesForPrediction,
      feedbackMultipliers,
      language: household.language,
      referenceDate: getTodayIso(),
    });
  }, [
    purchases,
    household.restockLookbackMonths,
    household.restockAlertDays,
    household.minPurchasesForPrediction,
    household.language,
    feedbackMultipliers,
  ]);

  // Mirror predictions to Supabase so the nightly pg_cron job can auto-add items
  const lastSyncedPredictionsRef = useRef('');
  useEffect(() => {
    if (!isCloud || isLoading || predictions.length === 0) return;
    const signature = predictions
      .map(
        (p) =>
          `${p.canonicalName}|${p.lastPurchaseDate}|${p.expectedDurationDays.toFixed(1)}|${p.estimatedDaysRemaining.toFixed(1)}`
      )
      .join(';');
    if (signature === lastSyncedPredictionsRef.current) return;
    lastSyncedPredictionsRef.current = signature;
    persist((client) => syncRestockPredictions(client, householdId, predictions));
  }, [isCloud, isLoading, predictions, persist, householdId]);

  const currentMember = household.members.find((m) => m.id === currentMemberId) ||
    household.members[0] || {
      id: currentMemberId,
      name: userEmail?.split('@')[0] || 'Tú',
      email: userEmail || '',
      role: 'member' as UserRole,
      avatarUrl: '',
      accentColor: '#2563eb',
      joinedAt: '',
    };
  const isAdmin = currentMember.role === 'admin';
  const pendingShoppingCount = shoppingList.filter((i) => !i.isChecked).length;
  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;

  // ------------------------------------------------------------------------
  // Handlers
  // ------------------------------------------------------------------------

  const pushNotification = (n: Omit<HouseholdNotification, 'id' | 'isRead' | 'createdAt'>) => {
    const notification: HouseholdNotification = {
      ...n,
      id: newId(),
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    setNotifications((prev) => [notification, ...prev]);
    return notification;
  };

  const saveSupermarkets = (next: SupermarketStore[]) => {
    setHousehold((prev) => ({ ...prev, supermarkets: next }));
    persist((client) => updateSupermarkets(client, householdId, next));
  };

  const handleCreateSupermarket = (newStore: Omit<SupermarketStore, 'id'>) => {
    if (
      baseHousehold.supermarkets.some(
        (s) => s.name.toLowerCase() === newStore.name.toLowerCase()
      )
    ) {
      return;
    }
    saveSupermarkets([...baseHousehold.supermarkets, { ...newStore, id: `sm-${newId()}` }]);
  };

  const handleDeleteSupermarket = (id: string) => {
    saveSupermarkets(baseHousehold.supermarkets.filter((s) => s.id !== id));
  };

  const updateSettings = (
    patch: Partial<
      Pick<
        Household,
        | 'monthlyBudget'
        | 'name'
        | 'restockLookbackMonths'
        | 'restockAlertDays'
        | 'minPurchasesForPrediction'
        | 'priceAlertThreshold'
      >
    >
  ) => {
    if (isCloud && !isAdmin) {
      showToast(tr('Solo un administrador del hogar puede cambiar estos ajustes.', 'Only a household admin can change these settings.'));
      return;
    }
    setHousehold((prev) => ({ ...prev, ...patch }));
    persist((client) => updateHouseholdSettings(client, householdId, patch));
  };

  // Handler: Save a newly scanned or manually confirmed receipt
  const handleSavePurchase = (scanned: Purchase, digital?: DigitalInvoiceBundle) => {
    // Fresh UUIDs so rows are valid for Postgres and stable across devices
    const purchaseId = newId();
    const reviewedInbound = queuedReview?.id.startsWith(INBOUND_QUEUE_PREFIX)
      ? queuedReview.id.slice(INBOUND_QUEUE_PREFIX.length)
      : undefined;
    const newPurchase: Purchase = {
      ...scanned,
      id: purchaseId,
      inboundInvoiceId: scanned.inboundInvoiceId ?? reviewedInbound ?? (digital && isCloud ? digital.id : undefined),
      householdId: householdId || scanned.householdId,
      items: scanned.items.map((it) => ({ ...it, id: newId(), purchaseId })),
    };
    setPurchases((prev) => [newPurchase, ...prev]);

    // Usual products that got more expensive than their recent average in this store
    const newPriceAlerts = computePriceAlerts(
      newPurchase,
      purchases,
      household.priceAlertThreshold ?? DEFAULT_PRICE_ALERT_THRESHOLD,
      new Set(priceAlertMutes),
      newId
    );
    if (newPriceAlerts.length > 0) {
      setPriceAlerts((prev) => [...newPriceAlerts, ...prev]);
      if (isCloud && sb) notifyPriceAlerts(sb, householdId, newPriceAlerts);
    }

    // Only groceries go to the pantry (a drill or a shirt doesn't run out)
    const newPantryEntries: PantryItem[] = newPurchase.items.filter((item) => GROCERY_CATEGORIES.has(item.category)).map((item) => {
      const normInfo = normalizeReceiptProduct(item.normalizedName);
      return {
        id: newId(),
        name: item.normalizedName,
        canonicalName: item.canonicalName,
        category: item.category,
        storageLocation: normInfo.storageLocation,
        quantityLabel: `${item.quantity} ${item.unit} (${item.baseUnitQuantity.toLocaleString('es-CR')} ${item.baseUnit})`,
        baseQuantity: item.baseUnitQuantity,
        baseUnit: item.baseUnit,
        remainingPercentage: 100,
        purchasedDate: newPurchase.purchaseDate,
        estimatedExpiryDate: getIsoDaysFromNow(
          normInfo.shelfLifeDays,
          newPurchase.purchaseDate
        ),
        status: 'available',
        addedBy: newPurchase.createdBy,
      };
    });
    // Products already in the pantry because they were checked off the list are replaced, not duplicated
    const replacedPantryIds = new Set<string>();
    for (const entry of newPantryEntries) {
      const previous = findListPantryEntry(pantry, entry, replacedPantryIds);
      if (!previous) continue;
      replacedPantryIds.add(previous.id);
      entry.remainingPercentage = previous.remainingPercentage;
      entry.status = previous.status;
    }
    setPantry((prev) => [...newPantryEntries, ...prev.filter((p) => !replacedPantryIds.has(p.id))]);

    const matches = matchPurchasedItemsToShoppingList(shoppingList, newPurchase.items);
    const matchedIdMap = new Map(
      matches.map((m) => [m.shoppingListItemId, m.matchedReceiptItemName])
    );
    const checkedAt = new Date().toISOString();
    const crossedOff: ShoppingListItem[] = shoppingList
      .filter((item) => matchedIdMap.has(item.id))
      .map((item) => ({
        ...item,
        isChecked: true,
        checkedBy: newPurchase.createdBy,
        checkedAt,
        matchedPurchaseId: newPurchase.id,
        matchedReceiptItemName: matchedIdMap.get(item.id),
      }));

    let crossOffNotification: HouseholdNotification | null = null;
    if (crossedOff.length > 0) {
      const crossedMap = new Map(crossedOff.map((c) => [c.id, c]));
      const updatedList = shoppingList.map((item) => crossedMap.get(item.id) ?? item);
      setShoppingList(updatedList);
      setLastCrossedOffIds(crossedOff.map((c) => c.id));
      setAutoCrossOffSummary({
        id: newId(),
        purchaseId: newPurchase.id,
        supermarket: newPurchase.supermarket,
        crossedOffItems: matches,
        pendingCount: updatedList.filter((i) => !i.isChecked).length,
        timestamp: checkedAt,
      });
      crossOffNotification = pushNotification({
        type: 'auto_cross_off',
        title: tr(`Tachado automático: ${matches.length} productos de la lista`, `Auto check-off: ${matches.length} items on the list`),
        message: `La factura de ${newPurchase.supermarket} coincidió con ${matches
          .map((m) => m.shoppingListName)
          .join(', ')}.`,
      });
    }

    // Order matters: list items reference the purchase through a foreign key
    persist(async (client) => {
      // Digital invoice imported by hand: its files and row go first (the purchase points to it)
      if (digital && newPurchase.inboundInvoiceId === digital.id) {
        const stored = await saveDigitalInvoice(client, householdId, digital).catch(() => null);
        if (!stored) {
          newPurchase.inboundInvoiceId = undefined;
          setPurchases((prev) => prev.map((p) => (p.id === newPurchase.id ? { ...p, inboundInvoiceId: undefined } : p)));
        }
      }
      await insertPurchase(client, householdId, newPurchase);
      await deletePantryItems(client, [...replacedPantryIds]);
      await insertPantryItems(client, householdId, newPantryEntries);
      await updateShoppingItems(client, crossedOff);
      if (crossOffNotification) await insertNotification(client, householdId, crossOffNotification);
      // Optional table: a household without the migration still saves the receipt
      await insertPriceAlerts(client, householdId, currentMemberId, newPriceAlerts).catch((err) =>
        devLog('warn', 'Alertas de precio', 'No se guardaron las alertas', { detail: String(err) })
      );
    });

    if (isCloud) {
      showToast(tr(`Compra de ${newPurchase.supermarket} guardada`, `${newPurchase.supermarket} purchase saved`), 'success');
    }
  };

  // Handler: Save an edited receipt (same id; items replaced). Pantry entries are left as they are.
  const handleUpdatePurchase = (edited: Purchase) => {
    const original = purchases.find((p) => p.id === edited.id);
    const updated: Purchase = {
      ...edited,
      householdId: original?.householdId || householdId || edited.householdId,
      receiptImageUrl: original?.receiptImageUrl ?? edited.receiptImageUrl,
      items: edited.items.map((it) => ({ ...it, id: newId(), purchaseId: edited.id })),
    };
    setPurchases((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setEditingPurchase(null);
    setInspectedPurchase(null);
    persist((client) => updatePurchase(client, householdId, updated));
    showToast(tr(`Compra de ${updated.supermarket} actualizada`, `${updated.supermarket} purchase updated`), 'success');
  };

  // Handler: Delete a receipt; list items it had crossed off stay checked but are unlinked
  const handleDeletePurchase = (target: Purchase) => {
    setPurchases((prev) => prev.filter((p) => p.id !== target.id));
    setShoppingList((prev) =>
      prev.map((item) =>
        item.matchedPurchaseId === target.id ? { ...item, matchedPurchaseId: undefined } : item
      )
    );
    setInspectedPurchase(null);
    persist((client) => deletePurchase(client, householdId, target.id));
    showToast(tr(`Compra de ${target.supermarket} eliminada`, `${target.supermarket} purchase deleted`), 'success');
  };

  const handleUndoAutoCrossOff = () => {
    if (lastCrossedOffIds.length === 0) return;
    const idSet = new Set(lastCrossedOffIds);
    const restored: ShoppingListItem[] = shoppingList
      .filter((item) => idSet.has(item.id))
      .map((item) => ({
        ...item,
        isChecked: false,
        checkedBy: undefined,
        checkedAt: undefined,
        matchedPurchaseId: undefined,
        matchedReceiptItemName: undefined,
      }));
    const restoredMap = new Map(restored.map((r) => [r.id, r]));
    setShoppingList((prev) => prev.map((item) => restoredMap.get(item.id) ?? item));
    setAutoCrossOffSummary(null);
    setLastCrossedOffIds([]);
    persistOffline([{ kind: 'updateList', items: restored }]);
  };

  const handleAddShoppingItems = (
    newItems: {
      name: string;
      canonicalName: string;
      category: GroceryCategory;
      quantity: number;
      unit: string;
      isPredicted?: boolean;
      predictedReason?: string;
      store?: string;
    }[]
  ) => {
    const createdAt = new Date().toISOString();
    const created: ShoppingListItem[] = newItems.map((it) => ({
      id: newId(),
      name: it.name,
      canonicalName: it.canonicalName,
      category: it.category,
      ...standardizeQuantity(it.quantity, it.unit),
      isChecked: false,
      isPredicted: Boolean(it.isPredicted),
      predictedReason: it.predictedReason,
      store: it.store,
      createdBy: currentMemberId,
      createdAt,
    }));
    setShoppingList((prev) => [...created, ...prev]);
    persistOffline([{ kind: 'insertList', householdId, items: created }]);
    if (isCloud && sb) {
      const manual = created.filter((it) => !it.isPredicted).map((it) => it.name);
      if (manual.length > 0) notifyListAdded(sb, householdId, manual);
    }
  };

  const handleToggleShoppingItem = (id: string) => {
    const item = shoppingList.find((it) => it.id === id);
    if (!item) return;
    const updated: ShoppingListItem = {
      ...item,
      isChecked: !item.isChecked,
      checkedBy: !item.isChecked ? currentMemberId : undefined,
      checkedAt: !item.isChecked ? new Date().toISOString() : undefined,
    };
    setShoppingList((prev) => prev.map((it) => (it.id === id ? updated : it)));

    // Checking an item off puts it in the pantry (same id, so unchecking can take it back out)
    const linkedPantry = pantry.find((p) => p.id === id && p.fromShoppingList);
    if (updated.isChecked && !pantry.some((p) => p.id === id)) {
      const entry = pantryEntryFromListItem(updated, currentMemberId);
      setPantry((prev) => [entry, ...prev]);
      persistOffline([
        { kind: 'updateList', items: [updated] },
        { kind: 'insertPantry', householdId, items: [entry] },
      ]);
      return;
    }
    if (!updated.isChecked && linkedPantry) {
      setPantry((prev) => prev.filter((p) => p.id !== id));
      persistOffline([
        { kind: 'updateList', items: [updated] },
        { kind: 'deletePantry', ids: [id] },
      ]);
      return;
    }
    persistOffline([{ kind: 'updateList', items: [updated] }]);
  };

  const handleSetShoppingStore = (id: string, store: string | undefined) => {
    const item = shoppingList.find((it) => it.id === id);
    if (!item) return;
    const updated: ShoppingListItem = { ...item, store: store?.trim() || undefined };
    setShoppingList((prev) => prev.map((it) => (it.id === id ? updated : it)));
    persistOffline([{ kind: 'updateList', items: [updated] }]);
  };

  const handleDeleteShoppingItem = (id: string) => {
    setShoppingList((prev) => prev.filter((it) => it.id !== id));
    persistOffline([{ kind: 'deleteList', ids: [id] }]);
  };

  const handleClearChecked = () => {
    const ids = shoppingList.filter((it) => it.isChecked).map((it) => it.id);
    setShoppingList((prev) => prev.filter((it) => !it.isChecked));
    persistOffline([{ kind: 'deleteList', ids }]);
  };

  // ------------------------------------------------------------------------
  // Facturas por correo: review, discard and optional automatic import
  // ------------------------------------------------------------------------
  const handleReviewInbound = async (invoice: InboundInvoice) => {
    if (!sb) return;
    // Incomplete sets (or ones Hacienda rejected) are never imported on their own: ask first
    if (isHaciendaRejected(invoice)) {
      if (!window.confirm(tr('Hacienda rechazó esta factura, así que puede no ser válida. ¿La procesas igualmente?', 'Hacienda rejected this invoice, so it may not be valid. Process it anyway?'))) return;
    } else if (!invoice.isComplete) {
      if (!window.confirm(tr(`Esta factura llegó incompleta. ${missingText(invoice.missing)}. ¿La procesas igualmente?`, 'This invoice arrived incomplete. Process it anyway?'))) return;
    }
    setInboundBusyId(invoice.id);
    try {
      const scan = await loadInboundScan(sb, invoice);
      if (!scan) {
        showToast(tr('No pudimos leer esa factura. Puedes descartarla y registrarla a mano.', 'We could not read that invoice. You can discard it and enter it by hand.'));
        return;
      }
      setQueuedReview({ id: `${INBOUND_QUEUE_PREFIX}${invoice.id}`, dataUrl: scan.dataUrl, result: scan.result });
    } finally {
      setInboundBusyId(null);
    }
  };

  const handleDiscardInbound = (invoice: InboundInvoice) => {
    setInboundInvoices((prev) => prev.filter((i) => i.id !== invoice.id));
    persist((client) => setInboundStatus(client, invoice.id, 'rejected'));
  };

  const handleOpenInboundFile = async (file: InboundFile, download: boolean) => {
    if (!sb) return;
    const url = await inboundFileUrl(sb, file.path, download ? file.name : undefined);
    if (!url) return showToast(tr('No se pudo abrir el archivo.', 'The file could not be opened.'));
    if (!download) {
      const downloadUrl = (await inboundFileUrl(sb, file.path, file.name)) ?? undefined;
      openFileViewer({
        url,
        name: file.name,
        mime: file.part === 'pdf' ? 'application/pdf' : 'application/xml',
        downloadUrl,
      });
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  // Email invoice behind the purchase being viewed (null = none)
  const [inspectedInbound, setInspectedInbound] = useState<InboundInvoice | null>(null);
  useEffect(() => {
    setInspectedInbound(null);
    const inboundId = inspectedPurchase?.inboundInvoiceId;
    if (!sb || !isCloud || !inboundId) return;
    let active = true;
    void inboundInvoiceForPurchase(sb, inboundId).then((inv) => active && setInspectedInbound(inv));
    return () => {
      active = false;
    };
  }, [sb, isCloud, inspectedPurchase?.inboundInvoiceId]);

  const savePurchaseRef = useRef(handleSavePurchase);
  savePurchaseRef.current = handleSavePurchase;
  const autoImportingRef = useRef(false);
  const autoImportTriedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!isCloud || !sb || isLoading || !invoiceMailbox?.autoImport || autoImportingRef.current) return;
    // Each invoice is tried once per session, so one that can't be read doesn't loop
    const candidates = inboundInvoices.filter((i) => canAutoImport(i) && !autoImportTriedRef.current.has(i.id));
    if (candidates.length === 0) return;
    autoImportingRef.current = true;
    void (async () => {
      const importedIds = new Set<string>();
      for (const invoice of candidates) {
        autoImportTriedRef.current.add(invoice.id);
        const scan = await loadInboundScan(sb, invoice);
        if (!scan || !(await claimInboundForImport(sb, invoice.id))) continue;
        savePurchaseRef.current(purchaseFromScan(scan.result, scan.dataUrl, baseHousehold.supermarkets, currentMemberId, invoice.id));
        importedIds.add(invoice.id);
      }
      const imported = importedIds.size;
      if (imported > 0) {
        setInboundInvoices((prev) => prev.filter((i) => !importedIds.has(i.id)));
        showToast(
          tr(
            `${imported} ${imported === 1 ? 'factura importada' : 'facturas importadas'} del correo`,
            `${imported} ${imported === 1 ? 'invoice' : 'invoices'} imported from email`
          ),
          'success'
        );
      }
      autoImportingRef.current = false;
    })();
  }, [isCloud, sb, isLoading, invoiceMailbox, inboundInvoices, baseHousehold.supermarkets, currentMemberId, showToast]);

  // ------------------------------------------------------------------------
  // AI queue: requests saved while the AI was slow or down, retried in the background
  // ------------------------------------------------------------------------
  const aiQueue = useSyncExternalStore(subscribeAiQueue, getAiQueue);
  const myQueue = aiQueue.filter((e) => e.householdId === householdId);
  const queuedPending = myQueue.filter((e) => e.status === 'pending').length;
  const queuedReady = myQueue.filter((e) => e.kind === 'receipt' && e.status === 'ready');
  const addShoppingItemsRef = useRef(handleAddShoppingItems);
  addShoppingItemsRef.current = handleAddShoppingItems;
  const queueRunningRef = useRef(false);

  const processAiQueue = useCallback(async () => {
    if (queueRunningRef.current || !navigator.onLine || !isCloud) return;
    queueRunningRef.current = true;
    try {
      await loadAiQueue();
      for (const entry of getAiQueue()) {
        if (entry.householdId !== householdId || entry.status !== 'pending') continue;
        if (entry.kind === 'receipt') {
          const result = await scanReceiptImageWithAI(entry.dataUrl, entry.language);
          if (result.aiUnavailable) {
            updateAiQueueEntry(entry.id, { attempts: entry.attempts + 1 });
            break; // Still down: try again on the next round
          }
          updateAiQueueEntry(entry.id, { status: 'ready', result });
          showToast(tr('Una factura de la cola está lista para revisar', 'A queued receipt is ready to review'), 'success');
          notifyAiQueue('Canastica', tr('Una factura en cola está lista para revisar.', 'A queued receipt is ready to review.'));
        } else {
          const items = await parseShoppingInputWithAI(entry.text, entry.language);
          if (items === null) {
            updateAiQueueEntry(entry.id, { attempts: entry.attempts + 1 });
            break;
          }
          addShoppingItemsRef.current(items.length > 0 ? items : parseShoppingInputLocally(entry.text));
          removeAiQueueEntry(entry.id);
          showToast(tr('Se agregaron a la lista los productos que estaban en cola', 'The queued items were added to the list'), 'success');
          notifyAiQueue('Canastica', tr('Tu lista de compras en cola ya se agregó.', 'Your queued shopping list was added.'));
        }
      }
    } finally {
      queueRunningRef.current = false;
    }
  }, [householdId, isCloud, showToast]);

  useEffect(() => {
    void processAiQueue();
    const timer = window.setInterval(() => void processAiQueue(), 60_000);
    const onOnline = () => void processAiQueue();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [processAiQueue]);

  // New entries are tried right away (a minute later), not only on the next interval
  useEffect(() => {
    if (queuedPending === 0) return;
    const timer = window.setTimeout(() => void processAiQueue(), 45_000);
    return () => window.clearTimeout(timer);
  }, [queuedPending, processAiQueue]);

  // Ver cola > Reintentar: ask the AI again right now for this entry
  const retryQueueEntry = async (entry: AiQueueEntry) => {
    if (entry.kind === 'receipt') {
      const result = await scanReceiptImageWithAI(entry.dataUrl, entry.language);
      if (result.aiUnavailable) {
        updateAiQueueEntry(entry.id, { attempts: entry.attempts + 1 });
        return showToast(tr('La IA sigue sin responder. Puedes registrarla a mano.', 'The AI is still not answering. You can enter it by hand.'));
      }
      if (result.isBlurry) {
        updateAiQueueEntry(entry.id, { attempts: entry.attempts + 1 });
        return showToast(tr('La IA no pudo leer la foto. Regístrala a mano.', 'The AI could not read the photo. Enter it by hand.'));
      }
      updateAiQueueEntry(entry.id, { status: 'ready', result });
      return showToast(tr('Lista para revisar', 'Ready to review'), 'success');
    }
    const items = await parseShoppingInputWithAI(entry.text, entry.language);
    if (items === null) {
      updateAiQueueEntry(entry.id, { attempts: entry.attempts + 1 });
      return showToast(tr('La IA sigue sin responder.', 'The AI is still not answering.'));
    }
    addShoppingItemsRef.current(items.length > 0 ? items : parseShoppingInputLocally(entry.text));
    removeAiQueueEntry(entry.id);
    showToast(tr('Se agregaron a la lista', 'Added to the list'), 'success');
  };

  // Ver cola > A mano: open the photo and type the items (the entry leaves the queue when saved)
  const enterQueuedManually = (entry: AiQueueEntry) => {
    if (entry.kind === 'shopping') {
      addShoppingItemsRef.current(parseShoppingInputLocally(entry.text));
      removeAiQueueEntry(entry.id);
      return showToast(tr('Se agregaron a la lista sin IA', 'Added to the list without AI'), 'success');
    }
    setIsQueueOpen(false);
    setQueuedReview({ id: entry.id, dataUrl: entry.dataUrl, manual: true });
  };

  const openQueuedReview = (entry = queuedReady[0]) => {
    if (entry?.kind !== 'receipt' || !entry.result) return;
    setIsQueueOpen(false);
    setQueuedReview({ id: entry.id, dataUrl: entry.dataUrl, result: entry.result });
  };

  const loadActivity = useMemo(
    () => (isCloud && sb ? () => fetchHouseholdActivity(sb, householdId) : null),
    [isCloud, sb, householdId]
  );

  const handleRestockFeedback = (
    canonicalName: string,
    feedback: 'ran_out' | 'still_have_some',
    pantryItemId?: string
  ) => {
    const prevMultiplier = feedbackMultipliers[canonicalName] ?? 1.0;
    const nextMultiplier =
      feedback === 'ran_out'
        ? Number((prevMultiplier * 1.18).toFixed(3))
        : Number(Math.max(0.5, prevMultiplier * 0.86).toFixed(3));
    setFeedbackMultipliers((prev) => ({ ...prev, [canonicalName]: nextMultiplier }));
    persist((client) => saveFeedbackMultiplier(client, householdId, canonicalName, nextMultiplier));

    const isTarget = (p: PantryItem) =>
      pantryItemId ? p.id === pantryItemId : p.canonicalName.toLowerCase() === canonicalName.toLowerCase();
    const changedPantry: PantryItem[] = pantry.filter(isTarget).map((p) =>
      feedback === 'ran_out'
        ? { ...p, remainingPercentage: 0, status: 'ran_out' }
        : {
            ...p,
            remainingPercentage: Math.min(100, p.remainingPercentage + 25),
            status: 'available',
          }
    );
    if (changedPantry.length > 0) {
      const changedMap = new Map(changedPantry.map((p) => [p.id, p]));
      setPantry((prev) => prev.map((p) => changedMap.get(p.id) ?? p));
      persist((client) => updatePantryItems(client, changedPantry));
    }

    if (feedback === 'ran_out') {
      const existsUnchecked = shoppingList.some(
        (s) =>
          !s.isChecked &&
          (s.canonicalName.toLowerCase() === canonicalName.toLowerCase() ||
            s.name.toLowerCase().includes(canonicalName.toLowerCase()))
      );

      if (!existsUnchecked) {
        const norm = normalizeReceiptProduct(canonicalName);
        handleAddShoppingItems([
          {
            name: canonicalName,
            canonicalName,
            category: norm.category,
            quantity: 1,
            unit: norm.baseUnit === 'ml' ? 'L' : norm.baseUnit === 'g' ? 'kg' : 'paq',
            isPredicted: true,
            predictedReason: tr(`${currentMember.name} marcó que se acabó`, `${currentMember.name} marked it as finished`),
          },
        ]);
      }

      const n = pushNotification({
        type: 'restock_alert',
        title: `${canonicalName} marcado como Agotado`,
        message: tr(
          `${currentMember.name} indicó que ${canonicalName} se acabó. Se agregó a la lista.`,
          `${currentMember.name} said ${canonicalName} ran out. It was added to the list.`
        ),
      });
      persist((client) => insertNotification(client, householdId, n));
    }
  };

  const handleOpenNotifications = () => {
    setIsNotifOpen((o) => !o);
    if (unreadNotifCount > 0) {
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      persist((client) => markNotificationsRead(client, householdId));
    }
  };

  const handleResetDemoData = () => {
    localStorage.removeItem(DEMO_STATE_STORAGE_KEY);
    setHousehold(INITIAL_HOUSEHOLD);
    setCurrentMemberId('mem-alex');
    setPurchases(INITIAL_PURCHASES);
    setShoppingList(INITIAL_SHOPPING_LIST);
    setPantry(INITIAL_PANTRY);
    setSettlements(INITIAL_SETTLEMENTS);
    setNotifications(INITIAL_NOTIFICATIONS);
    setFeedbackMultipliers({});
    setAutoCrossOffSummary(null);
  };

  const lang = household.language;
  const cur = household.currency;
  // Shared language: tr() in every child reads it during this same render
  primeAppLanguage(lang);
  useEffect(() => setAppLanguage(lang), [lang]);

  const navItems: {
    id: TabId;
    label: string;
    shortLabel: string;
    subtitle: string;
    icon: typeof House;
    badge?: number;
  }[] = [
    {
      id: 'dashboard',
      label: lang === 'es' ? 'Inicio' : 'Home',
      shortLabel: lang === 'es' ? 'Inicio' : 'Home',
      subtitle: lang === 'es' ? 'Resumen del mes' : 'Monthly overview',
      icon: House,
    },
    {
      id: 'shopping-list',
      label: lang === 'es' ? 'Lista' : 'List',
      shortLabel: lang === 'es' ? 'Lista' : 'List',
      subtitle: lang === 'es' ? 'Lo que falta comprar' : 'What to buy',
      icon: ListChecks,
      badge: pendingShoppingCount,
    },
    {
      id: 'restock-ai',
      label: lang === 'es' ? 'Reposición' : 'Restock',
      shortLabel: lang === 'es' ? 'Reponer' : 'Restock',
      subtitle: lang === 'es' ? 'Qué se acaba pronto' : 'Running out soon',
      icon: Sparkles,
      badge: predictions.filter((p) => p.estimatedDaysRemaining <= household.restockAlertDays)
        .length,
    },
    {
      id: 'pantry',
      label: lang === 'es' ? 'Despensa' : 'Pantry',
      shortLabel: lang === 'es' ? 'Despensa' : 'Pantry',
      subtitle: lang === 'es' ? 'Lo que hay en casa' : 'What you have',
      icon: Package,
    },
    {
      id: 'analytics',
      label: lang === 'es' ? 'Gastos' : 'Spending',
      shortLabel: lang === 'es' ? 'Gastos' : 'Spend',
      subtitle: lang === 'es' ? 'Precios y tiendas' : 'Prices & stores',
      icon: BarChart3,
    },
    {
      id: 'household',
      label: lang === 'es' ? 'Hogar' : 'Household',
      shortLabel: lang === 'es' ? 'Hogar' : 'Household',
      subtitle: lang === 'es' ? 'Miembros y saldos' : 'Members & balances',
      icon: Users,
    },
  ];

  const activeNavMeta =
    activeTab === 'settings'
      ? { label: lang === 'es' ? 'Ajustes' : 'Settings' }
      : navItems.find((n) => n.id === activeTab) || navItems[0];
  const restockBadge = navItems.find((n) => n.id === 'restock-ai')?.badge ?? 0;

  // Plain module state (no re-render): tells problem reports where the user is
  setReportScreenContext({
    screen: activeNavMeta.label,
    openPanel: editingPurchase
      ? 'Editar compra'
      : isScannerOpen
      ? 'Escáner de facturas'
      : inspectedPurchase
      ? 'Detalle de factura'
      : isAssistantOpen
      ? 'Asistente'
      : activeTab === 'settings' && settingsSection
      ? `Ajustes: ${settingsSection}`
      : null,
    householdId: isCloud ? householdId : null,
    language: lang,
  });

  const monthPrefix = getCurrentMonthPrefix();
  const monthSpent = purchases
    .filter((p) => p.purchaseDate.startsWith(monthPrefix))
    .reduce((s, p) => s + p.totalAmount, 0);
  const monthPct = Math.min(
    100,
    Math.round((monthSpent / Math.max(1, household.monthlyBudget)) * 100)
  );

  const handleUpdateMemberRole = (memberId: string, role: UserRole) => {
    if (isCloud && !isAdmin) {
      showToast(tr('Solo un administrador puede cambiar roles.', 'Only an admin can change roles.'));
      return;
    }
    if (
      isCloud &&
      role === 'member' &&
      household.members.filter((m) => m.role === 'admin').length <= 1 &&
      household.members.find((m) => m.id === memberId)?.role === 'admin'
    ) {
      showToast(tr('El hogar necesita al menos un administrador.', 'The household needs at least one admin.'));
      return;
    }
    setHousehold((prev) => ({
      ...prev,
      members: prev.members.map((m) => (m.id === memberId ? { ...m, role } : m)),
    }));
    persist((client) => updateMemberRole(client, householdId, memberId, role));
  };

  // Back button / swipe back: a settings section goes back to the list, any other tab goes to Inicio
  useBackClose(activeTab !== 'dashboard', () => {
    setActiveTab('dashboard');
    setSettingsSection(null);
  });
  useBackClose(activeTab === 'settings' && settingsSection !== null, () => setSettingsSection(null));

  const selectTab = (tab: TabId) => {
    setActiveTab(tab);
    setIsMoreOpen(false);
    setIsNotifOpen(false);
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
  };

  const openSettings = (section: SettingsSectionId | null = null) => {
    setSettingsSection(section);
    selectTab('settings');
  };

  // ------------------------------------------------------------------------
  // Loading / error screens (cloud only)
  // ------------------------------------------------------------------------

  if (isCloud && isLoading) {
    return (
      <div className="h-dvh w-full flex flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <BrandMark className="w-12 h-12 rounded-2xl" />
        <div className="flex items-center gap-2 text-sm text-[var(--text-muted)]">
          <Loader2 className="w-4 h-4 animate-spin" /> {tr('Cargando tu hogar…', 'Loading your household…')}
        </div>
      </div>
    );
  }

  if (isCloud && loadError && !baseHousehold.id) {
    return (
      <div className="h-dvh w-full flex items-center justify-center p-4 bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="liquid-glass rounded-2xl p-5 max-w-sm w-full space-y-3 text-center">
          <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
          <p className="text-base font-bold">{tr('No pudimos cargar tu hogar', 'We could not load your household')}</p>
          <p className="text-sm text-[var(--text-muted)]">{loadError}</p>
          <div className="flex gap-2">
            <button
              onClick={onSignOut}
              className="flex-1 min-h-[44px] rounded-xl liquid-glass-subtle liquid-glass-interactive text-sm font-semibold"
            >
              {tr('Cerrar sesión', 'Sign out')}
            </button>
            <button
              onClick={() => void reload()}
              className="flex-1 min-h-[44px] rounded-xl liquid-lens-btn text-sm font-bold flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-4 h-4" /> {tr('Reintentar', 'Retry')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const syncBadge = !isOnline ? (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
      <WifiOff className="w-3 h-3" /> {lang === 'es' ? 'Sin conexión' : 'Offline'}
      {offlinePending > 0 && ` · ${offlinePending} ${lang === 'es' ? 'por subir' : 'to sync'}`}
    </span>
  ) : !isCloud ? (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-700 dark:text-violet-300">
      {lang === 'es' ? 'Modo prueba' : 'Demo'}
    </span>
  ) : (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
        realtimeConnected
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'bg-slate-500/10 text-[var(--text-muted)]'
      }`}
    >
      {isSyncing ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : (
        <span
          className={`w-1.5 h-1.5 rounded-full ${realtimeConnected ? 'bg-emerald-500' : 'bg-slate-400'}`}
        />
      )}
      {realtimeConnected ? (lang === 'es' ? 'En vivo' : 'Live') : lang === 'es' ? 'Conectando' : 'Connecting'}
    </span>
  );

  const isMoreTab = activeTab === 'restock-ai' || activeTab === 'analytics' || activeTab === 'household' || activeTab === 'settings';
  const mobileTabs: { id: TabId | 'scan' | 'more'; label: string; icon: typeof House; badge?: number }[] = [
    { id: 'dashboard', label: lang === 'es' ? 'Inicio' : 'Home', icon: House },
    { id: 'shopping-list', label: lang === 'es' ? 'Lista' : 'List', icon: ListChecks, badge: pendingShoppingCount },
    { id: 'scan', label: lang === 'es' ? 'Escanear' : 'Scan', icon: ScanLine },
    { id: 'pantry', label: lang === 'es' ? 'Despensa' : 'Pantry', icon: Package },
    { id: 'more', label: lang === 'es' ? 'Más' : 'More', icon: LayoutGrid, badge: restockBadge || undefined },
  ];
  const todayLabel = new Date().toLocaleDateString(lang === 'es' ? 'es-CR' : 'en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div className="h-dvh w-full overflow-hidden flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ====================================================================
          Desktop sidebar
          ==================================================================== */}
      <aside className="hidden lg:flex lg:w-64 xl:w-72 shrink-0 flex-col border-r border-[var(--glass-border)] bg-[var(--bg-sidebar)] px-4 py-5 h-full select-none">
        <button onClick={() => selectTab('dashboard')} className="flex items-center gap-3 min-w-0 px-2 text-left">
          <BrandMark className="w-10 h-10 rounded-xl" />
          <div className="min-w-0">
            <h1 className="text-base font-bold tracking-tight">Canastica</h1>
            <p className="text-xs text-[var(--text-muted)] truncate">{household.name}</p>
          </div>
        </button>

        <button
          onClick={() => setIsScannerOpen(true)}
          className="mt-6 h-11 rounded-xl bg-avocado-600 hover:bg-avocado-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition shadow-sm"
        >
          <ScanLine className="w-5 h-5" />
          {lang === 'es' ? 'Escanear factura' : 'Scan receipt'}
        </button>

        <nav className="mt-6 space-y-1 flex-1 overflow-y-auto no-scrollbar" aria-label={tr('Secciones', 'Sections')}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => selectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full h-10 px-3 rounded-lg flex items-center gap-3 text-sm font-medium transition ${
                  isActive
                    ? 'bg-avocado-100 text-avocado-800 dark:bg-avocado-500/15 dark:text-avocado-200'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--glass-bg-hover)]'
                }`}
              >
                <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'nav-active-icon' : ''}`} />
                <span className="flex-1 text-left truncate">{item.label}</span>
                {item.badge ? (
                  <span
                    className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold flex items-center justify-center ${
                      isActive ? 'bg-avocado-600 text-white' : 'bg-[var(--glass-bg-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="pt-4 space-y-3">
          <button
            onClick={() => selectTab('dashboard')}
            className="w-full text-left rounded-xl bg-[var(--glass-bg-subtle)] p-3 space-y-2"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text-secondary)] capitalize">
                {lang === 'es' ? 'Presupuesto' : 'Budget'} {monthName(monthPrefix, lang, true)}
              </span>
              <span className="font-bold text-avocado-700 dark:text-avocado-300">{monthPct}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
              <div className="h-full rounded-full bg-avocado-600 transition-all duration-500 animate-grow-x" style={{ width: `${monthPct}%` }} />
            </div>
            <div className="flex justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
              <span>{formatCurrency(monthSpent, cur, true)}</span>
              <span>{formatCurrency(household.monthlyBudget, cur, true)}</span>
            </div>
          </button>
          <button
            onClick={() => openSettings()}
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            className={`w-full flex items-center gap-3 p-2 rounded-xl text-left transition ${
              activeTab === 'settings' ? 'bg-avocado-100 dark:bg-avocado-500/15' : 'hover:bg-[var(--glass-bg-hover)]'
            }`}
          >
            <Avatar name={currentMember.name} src={currentMember.avatarUrl} color={currentMember.accentColor} className="w-9 h-9" />
            <span className="flex-1 min-w-0">
              <span className="text-sm font-semibold block truncate">{currentMember.name}</span>
              <span className="text-xs text-[var(--text-muted)]">{lang === 'es' ? 'Ajustes' : 'Settings'}</span>
            </span>
            <Settings className="w-4 h-4 text-[var(--text-muted)]" />
          </button>
        </div>
      </aside>

      {/* ====================================================================
          Main column (the only scroll area)
          ==================================================================== */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="shrink-0 z-30 bg-[var(--bg-canvas)] pt-[env(safe-area-inset-top)] border-b border-[var(--glass-border)] lg:border-b-0">
          <div className="mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 xl:px-10 h-16 lg:h-20 flex items-center gap-3">
            <BrandMark className="lg:hidden w-9 h-9 rounded-xl" />
            <div className="min-w-0 flex-1">
              <p className="hidden lg:block text-sm text-[var(--text-muted)] first-letter:uppercase">{todayLabel}</p>
              <h2 className="text-lg lg:text-2xl font-bold tracking-tight truncate leading-tight">{activeNavMeta.label}</h2>
              <p className="lg:hidden text-xs text-[var(--text-muted)] truncate">{household.name}</p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span className="hidden md:inline-flex">{syncBadge}</span>
              <button
                onClick={() => setIsAssistantOpen(true)}
                className="h-10 min-w-10 px-2.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--glass-border)] hover:bg-[var(--glass-bg-hover)] text-sm font-semibold flex items-center justify-center gap-1.5 text-avocado-700 dark:text-avocado-300"
                aria-label={tr('Abrir asistente', 'Open assistant')}
              >
                <Bot className="w-5 h-5" />
                <span className="hidden xl:inline">{lang === 'es' ? 'Asistente' : 'Assistant'}</span>
              </button>
              <button
                onClick={() => openReportProblem()}
                className="h-10 min-w-10 px-2.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--glass-border)] hover:bg-[var(--glass-bg-hover)] text-sm font-semibold flex items-center justify-center gap-1.5 text-coral-500"
                aria-label={lang === 'es' ? 'Reportar un problema' : 'Report a problem'}
                title={lang === 'es' ? 'Reportar un problema' : 'Report a problem'}
              >
                <MessageSquareWarning className="w-5 h-5" />
                <span className="hidden xl:inline">{lang === 'es' ? 'Reportar' : 'Report'}</span>
              </button>
              <button
                onClick={onToggleTheme}
                className="hidden sm:flex w-10 h-10 rounded-xl bg-[var(--bg-primary)] border border-[var(--glass-border)] hover:bg-[var(--glass-bg-hover)] items-center justify-center"
                aria-label={theme === 'light' ? 'Modo oscuro' : 'Modo claro'}
              >
                {theme === 'light' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5 text-amber-300" />}
              </button>
              <div className="relative">
                <button
                  onClick={handleOpenNotifications}
                  className="w-10 h-10 rounded-xl bg-[var(--bg-primary)] border border-[var(--glass-border)] hover:bg-[var(--glass-bg-hover)] relative flex items-center justify-center"
                  aria-label={tr('Notificaciones', 'Notifications')}
                  aria-expanded={isNotifOpen}
                >
                  <Bell className={`w-5 h-5 ${unreadNotifCount > 0 ? 'animate-wiggle' : ''}`} />
                  {unreadNotifCount > 0 && (
                    <span className="animate-pop-in absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-coral-500 text-white text-[10px] font-bold flex items-center justify-center">
                      {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                    </span>
                  )}
                </button>
                {isNotifOpen && (
                  <>
                    <div className="fixed inset-0 z-40 bg-black/20 sm:bg-transparent" onClick={() => setIsNotifOpen(false)} />
                    <div className="fixed left-3 right-3 top-[calc(env(safe-area-inset-top)+68px)] sm:absolute sm:left-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-96 card shadow-xl p-3 space-y-2 z-50 animate-spring-in max-h-[70dvh] flex flex-col">
                      <div className="flex items-center justify-between pb-1 shrink-0">
                        <span className="text-sm font-bold px-1">{tr('Notificaciones', 'Notifications')}</span>
                        <button
                          onClick={() => setIsNotifOpen(false)}
                          className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--glass-bg-hover)]"
                          aria-label={tr('Cerrar', 'Close')}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="space-y-1.5 overflow-y-auto overscroll-contain stagger">
                        {notifications.length === 0 && (
                          <p className="text-sm text-[var(--text-muted)] text-center py-6">{tr('No tienes notificaciones.', 'No notifications.')}</p>
                        )}
                        {notifications.map((n) => (
                          <div key={n.id} className="rounded-xl bg-[var(--glass-bg-subtle)] p-3 space-y-0.5">
                            <div className="font-semibold text-avocado-700 dark:text-avocado-300 text-sm">{n.title}</div>
                            <p className="text-sm text-[var(--text-secondary)] leading-snug">{n.message}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
              <button
                onClick={() => openSettings()}
                className="lg:hidden w-10 h-10 rounded-full flex items-center justify-center"
                aria-label={tr('Ajustes', 'Settings')}
              >
                <Avatar name={currentMember.name} src={currentMember.avatarUrl} color={currentMember.accentColor} className="w-9 h-9" />
              </button>
            </div>
          </div>
        </header>

        <main
          id="main-scroll"
          className="flex-1 w-full overflow-y-auto overflow-x-hidden overscroll-contain pb-[calc(env(safe-area-inset-bottom)+112px)] lg:pb-10"
        >
          <div key={activeTab} className="mx-auto w-full max-w-[1600px] px-4 sm:px-6 lg:px-8 xl:px-10 pt-4 lg:pt-2 animate-page-in">
            {(queuedPending > 0 || queuedReady.length > 0) && (
              <div className="mb-3 liquid-glass rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 border border-amber-500/30">
                <span className="text-xs font-semibold">
                  {queuedReady.length > 0
                    ? tr(
                        `${queuedReady.length} ${queuedReady.length === 1 ? 'factura lista' : 'facturas listas'} para revisar`,
                        `${queuedReady.length} ${queuedReady.length === 1 ? 'receipt' : 'receipts'} ready to review`
                      )
                    : tr(`${queuedPending} en cola esperando a la IA`, `${queuedPending} queued, waiting for the AI`)}
                  {queuedReady.length > 0 && queuedPending > 0 && (
                    <span className="text-[var(--text-muted)] font-normal"> · {queuedPending} {tr('en espera', 'waiting')}</span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsQueueOpen(true)}
                    className="px-3 py-1 rounded-lg text-xs font-bold liquid-glass-subtle liquid-glass-interactive"
                  >
                    {tr('Ver cola', 'View queue')}
                  </button>
                  {queuedReady.length > 0 && (
                    <button
                      onClick={() => openQueuedReview()}
                      className="liquid-lens-btn px-3 py-1 rounded-lg text-xs font-bold"
                    >
                      {tr('Revisar', 'Review')}
                    </button>
                  )}
                  {queuedReady.length > 0 && (
                    <button
                      onClick={() => removeAiQueueEntry(queuedReady[0].id)}
                      className="text-[11px] text-rose-600 dark:text-rose-400 font-bold hover:underline"
                    >
                      {tr('Descartar', 'Discard')}
                    </button>
                  )}
                </div>
              </div>
            )}
            {activeTab === 'dashboard' && isCloud && (
              <InboundInvoicesCard
                invoices={inboundInvoices}
                currency={cur}
                busyId={inboundBusyId}
                onReview={(inv) => void handleReviewInbound(inv)}
                onOpenFile={(f, d) => void handleOpenInboundFile(f, d)}
                onDiscard={handleDiscardInbound}
                onOpenSettings={() => setIsEmailInvoicesOpen(true)}
              />
            )}
            {activeTab === 'dashboard' && (
              <PriceAlertsCard
                alerts={priceAlerts}
                currency={cur}
                threshold={household.priceAlertThreshold ?? DEFAULT_PRICE_ALERT_THRESHOLD}
                isAdmin={isAdmin || !isCloud}
                onDismiss={(ids) => {
                  const idSet = new Set(ids);
                  setPriceAlerts((prev) => prev.map((a) => (idSet.has(a.id) ? { ...a, seen: true } : a)));
                  persist((client) => markPriceAlertsSeen(client, ids));
                }}
                onMute={(alert) => {
                  const key = alert.canonicalName.trim().toLowerCase();
                  setPriceAlertMutes((prev) => [...new Set([...prev, key])]);
                  setPriceAlerts((prev) =>
                    prev.map((a) => (a.canonicalName.trim().toLowerCase() === key ? { ...a, seen: true } : a))
                  );
                  const ids = priceAlerts.filter((a) => a.canonicalName.trim().toLowerCase() === key).map((a) => a.id);
                  persist(async (client) => {
                    await mutePriceAlerts(client, householdId, currentMemberId, alert.canonicalName);
                    await markPriceAlertsSeen(client, ids);
                  });
                  showToast(tr(`No avisaremos más de ${alert.productName}`, `No more alerts for ${alert.productName}`), 'success');
                }}
                onChangeThreshold={(pct) => updateSettings({ priceAlertThreshold: pct })}
              />
            )}
            {activeTab === 'dashboard' && (
              <DashboardView
                household={household}
                purchases={purchases}
                predictions={predictions}
                onQuickAddShoppingItem={(item) => handleAddShoppingItems([item])}
                onRestockFeedback={(canonicalName, fb) => handleRestockFeedback(canonicalName, fb)}
                onInspectPurchase={(p) => setInspectedPurchase(p)}
                onOpenScanner={() => setIsScannerOpen(true)}
                onNavigateTab={(tab) => {
                  setAnalyticsSubTab(tab === 'purchases' ? 'purchases' : 'overview');
                  selectTab((tab === 'purchases' ? 'analytics' : tab) as TabId);
                }}
                onOpenAssistantWithPrompt={(prompt) => {
                  setAssistantInitialPrompt(prompt);
                  setIsAssistantOpen(true);
                }}
                onOpenSupermarketMode={() => setIsSupermarketMode(true)}
                pendingListCount={pendingShoppingCount}
                priceAlertCount={priceAlerts.filter((a) => !a.seen).length}
              />
            )}

            {activeTab === 'shopping-list' && (
              <ShoppingListView
                household={household}
                householdId={householdId}
                items={shoppingList}
                purchases={purchases}
                predictions={predictions}
                autoCrossOffSummary={autoCrossOffSummary}
                onAddParsedItems={handleAddShoppingItems}
                onToggleItem={handleToggleShoppingItem}
                onSetStore={handleSetShoppingStore}
                onDeleteItem={handleDeleteShoppingItem}
                onClearChecked={handleClearChecked}
                onUndoAutoCrossOff={handleUndoAutoCrossOff}
                onOpenScanner={() => setIsScannerOpen(true)}
                onOpenSupermarketMode={() => setIsSupermarketMode(true)}
                onShareList={isCloud ? () => setIsShareListOpen(true) : undefined}
              />
            )}

            {activeTab === 'restock-ai' && (
              <RestockPredictionView
                household={household}
                predictions={predictions}
                learningProducts={learningProducts}
                onUpdateSettings={updateSettings}
                onRestockFeedback={(canonicalName, fb) => handleRestockFeedback(canonicalName, fb)}
                onAddPredictedToList={(item) => handleAddShoppingItems([item])}
              />
            )}

            {activeTab === 'pantry' && (
              <PantryView
                household={household}
                pantryItems={pantry}
                onPantryFeedback={(pantryItemId, canonicalName, fb) =>
                  handleRestockFeedback(canonicalName, fb, pantryItemId)
                }
              />
            )}

            {activeTab === 'analytics' && (
              <AnalyticsAndPricesView
                household={household}
                purchases={purchases}
                onCreateSupermarket={handleCreateSupermarket}
                onDeleteSupermarket={handleDeleteSupermarket}
                sb={isCloud ? sb : null}
                onToast={showToast}
                onInspectPurchase={(p) => setInspectedPurchase(p)}
                initialSubTab={analyticsSubTab}
              />
            )}

            {activeTab === 'household' && (
              <HouseholdAndSplitsView
                mode={isCloud ? 'cloud' : 'demo'}
                loadActivity={loadActivity}
                household={household}
                currentMemberId={currentMemberId}
                purchases={purchases}
                settlements={settlements}
                onSwitchCurrentMember={(id) => setCurrentMemberId(id)}
                onOpenSettings={() => openSettings('hogar')}
                onUpdateMemberRole={handleUpdateMemberRole}
                onAddMember={(name, email) =>
                  setHousehold((prev) => ({
                    ...prev,
                    members: [
                      ...prev.members,
                      {
                        id: `mem-${newId()}`,
                        name,
                        email,
                        role: 'member',
                        avatarUrl: '',
                        accentColor: '#2563eb',
                        joinedAt: getTodayIso(),
                      },
                    ],
                  }))
                }
                onJoinHousehold={onJoinHousehold}
                onCreateSupermarket={handleCreateSupermarket}
                onAssignItem={(purchaseId, itemId, assignee) => {
                  const nextShared = assignee === 'shared';
                  const assignedTo = nextShared ? undefined : assignee;
                  setPurchases((prev) =>
                    prev.map((p) =>
                      p.id !== purchaseId
                        ? p
                        : {
                            ...p,
                            items: p.items.map((it) =>
                              it.id === itemId ? { ...it, isShared: nextShared, assignedTo } : it
                            ),
                          }
                    )
                  );
                  persist((client) => setPurchaseItemShared(client, itemId, nextShared, assignedTo));
                }}
                onRecordSettlement={(fromMemberId, toMemberId, amount, details) => {
                  const settlement: ExpenseSettlement = {
                    id: newId(),
                    fromMemberId,
                    toMemberId,
                    amount,
                    note: details.note || tr('Liquidación registrada en Canastica', 'Payment recorded in Canastica'),
                    settledAt: new Date().toISOString(),
                  };
                  setSettlements((prev) => [settlement, ...prev]);
                  persist(async (client) => {
                    const evidencePath = details.evidence
                      ? await uploadSettlementEvidence(client, householdId, settlement.id, details.evidence)
                      : undefined;
                    await insertSettlement(client, householdId, { ...settlement, evidencePath });
                    if (evidencePath) {
                      setSettlements((prev) =>
                        prev.map((s) => (s.id === settlement.id ? { ...s, evidencePath } : s))
                      );
                    }
                    void notifySettlementByEmail(settlement.id);
                  });
                  if (isCloud) showToast(tr('Liquidación registrada. Le avisaremos por correo.', 'Payment recorded. We will let them know by email.'), 'success');
                }}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsView
                mode={isCloud ? 'cloud' : 'demo'}
                household={household}
                householdId={householdId}
                member={currentMember}
                isAdmin={isAdmin}
                memberships={memberships}
                purchases={purchases}
                themePref={themePref}
                syncBadge={syncBadge}
                defaultPriceAlertThreshold={DEFAULT_PRICE_ALERT_THRESHOLD}
                section={settingsSection}
                onSectionChange={(s) => {
                  setSettingsSection(s);
                  document.getElementById('main-scroll')?.scrollTo({ top: 0 });
                }}
                onSetThemePref={onSetThemePref}
                onChangeCurrency={(c) => updatePrefs({ currency: c })}
                onChangeLanguage={(l) => updatePrefs({ language: l })}
                onUpdateSettings={updateSettings}
                onUpdateMemberRole={handleUpdateMemberRole}
                onCreateSupermarket={handleCreateSupermarket}
                onDeleteSupermarket={handleDeleteSupermarket}
                onSwitchHousehold={onSwitchHousehold}
                onSwitchDemoMember={
                  isCloud
                    ? undefined
                    : () => {
                        const idx = household.members.findIndex((m) => m.id === demoMemberId);
                        const next = household.members[(idx + 1) % household.members.length];
                        if (next) setCurrentMemberId(next.id);
                      }
                }
                onResetDemoData={() => {
                  handleResetDemoData();
                  showToast(tr('Datos de ejemplo restablecidos', 'Sample data reset'), 'success');
                }}
                onSignOut={onSignOut}
                onExitDemo={onExitDemo}
                onOpenEmailInvoices={isCloud && INBOUND_DOMAIN ? () => setIsEmailInvoicesOpen(true) : undefined}
                onGoToHousehold={() => selectTab('household')}
                sb={sb}
                userId={userId}
                onToast={showToast}
              />
            )}
          </div>
        </main>
      </div>

      {/* ====================================================================
          Mobile bottom bar: 4 sections + scan in the middle
          ==================================================================== */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[var(--bg-primary)]/95 backdrop-blur border-t border-[var(--glass-border)] pb-[env(safe-area-inset-bottom)]"
        aria-label={tr('Secciones', 'Sections')}
      >
        <div className="grid grid-cols-5 h-16 max-w-xl mx-auto">
          {mobileTabs.map((item) => {
            const Icon = item.icon;
            if (item.id === 'scan') {
              return (
                <button key="scan" onClick={() => setIsScannerOpen(true)} className="flex items-start justify-center" aria-label={item.label}>
                  <span className="-mt-6 w-14 h-14 rounded-2xl bg-avocado-600 text-white flex items-center justify-center shadow-lg shadow-avocado-700/30 ring-4 ring-[var(--bg-canvas)] active:scale-95 transition">
                    <Icon className="w-6 h-6" />
                  </span>
                </button>
              );
            }
            const isActive = item.id === 'more' ? isMoreTab || isMoreOpen : activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => (item.id === 'more' ? setIsMoreOpen(true) : selectTab(item.id as TabId))}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 text-[11px] transition ${
                  isActive ? 'text-avocado-700 dark:text-avocado-300 font-semibold' : 'text-[var(--text-muted)] font-medium'
                }`}
              >
                {isActive && <span className="nav-active-bar" aria-hidden="true" />}
                <Icon className={`w-6 h-6 ${isActive ? 'nav-active-icon' : ''}`} />
                <span className="truncate max-w-full px-0.5">{item.label}</span>
                {item.badge ? (
                  <span className="absolute top-1.5 left-1/2 ml-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-coral-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>

      {isMoreOpen && (
        <Sheet onClose={() => setIsMoreOpen(false)} title={lang === 'es' ? 'Más secciones' : 'More'} size="sm">
          <div className="grid grid-cols-2 gap-3 stagger">
            {navItems
              .filter((n) => n.id === 'restock-ai' || n.id === 'analytics' || n.id === 'household')
              .map((n) => {
                const Icon = n.icon;
                return (
                  <button
                    key={n.id}
                    onClick={() => {
                      setIsMoreOpen(false);
                      selectTab(n.id);
                    }}
                    className={`card p-4 text-left min-h-[104px] flex flex-col justify-between transition ${
                      activeTab === n.id ? 'ring-2 ring-avocado-500' : 'hover:bg-[var(--glass-bg-hover)]'
                    }`}
                  >
                    <span className="flex items-center justify-between">
                      <Icon className="w-6 h-6 text-avocado-600 dark:text-avocado-400" />
                      {n.badge ? (
                        <span className="min-w-5 h-5 px-1.5 rounded-full bg-coral-500 text-white text-[11px] font-bold flex items-center justify-center">
                          {n.badge}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-[15px] font-semibold leading-tight">{n.label}</span>
                  </button>
                );
              })}
            {[
              { key: 'settings', label: lang === 'es' ? 'Ajustes' : 'Settings', icon: Settings, run: () => openSettings(), active: activeTab === 'settings' },
              { key: 'market', label: lang === 'es' ? 'Modo súper' : 'Store mode', icon: ShoppingCart, run: () => setIsSupermarketMode(true), active: false },
              { key: 'assistant', label: lang === 'es' ? 'Asistente' : 'Assistant', icon: Bot, run: () => setIsAssistantOpen(true), active: false },
            ].map((a) => {
              const Icon = a.icon;
              return (
                <button
                  key={a.key}
                  onClick={() => {
                    setIsMoreOpen(false);
                    a.run();
                  }}
                  className={`card p-4 text-left min-h-[104px] flex flex-col justify-between transition ${
                    a.active ? 'ring-2 ring-avocado-500' : 'hover:bg-[var(--glass-bg-hover)]'
                  }`}
                >
                  <Icon className="w-6 h-6 text-avocado-600 dark:text-avocado-400" />
                  <span className="text-[15px] font-semibold leading-tight">{a.label}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 flex items-center justify-between rounded-xl bg-[var(--glass-bg-subtle)] px-3 py-2.5">
            <span className="text-sm text-[var(--text-secondary)]">{lang === 'es' ? 'Estado' : 'Status'}</span>
            {syncBadge}
          </div>
        </Sheet>
      )}

      {/* Toast */}
      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className="fixed z-[70] left-3 right-3 sm:left-auto sm:right-5 sm:w-96 top-[calc(env(safe-area-inset-top)+64px)] animate-toast-in"
        >
          <div
            className={`rounded-2xl px-4 py-3 text-sm font-semibold flex items-start gap-2.5 shadow-xl ${
              toast.kind === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-emerald-600 text-white'
            }`}
          >
            {toast.kind === 'error' ? (
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span className="flex-1">{toast.text}</span>
            <button onClick={() => setToast(null)} aria-label={tr('Cerrar', 'Close')} className="-mr-1">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Modals & Drawers */}
      <ReceiptScannerModal
        key={editingPurchase ? `edit-${editingPurchase.id}` : queuedReview ? `queued-${queuedReview.id}` : 'new'}
        isOpen={isScannerOpen || Boolean(editingPurchase) || Boolean(queuedReview)}
        onClose={() => {
          setIsScannerOpen(false);
          setEditingPurchase(null);
          setQueuedReview(null);
        }}
        householdId={householdId}
        queuedScan={queuedReview}
        onQueuedScanSaved={(queueId) => {
          // Invoice received by email and approved by the user
          if (!queueId.startsWith(INBOUND_QUEUE_PREFIX) || !sb) return;
          const inboundId = queueId.slice(INBOUND_QUEUE_PREFIX.length);
          setInboundInvoices((prev) => prev.filter((i) => i.id !== inboundId));
          // The purchase itself carries the link (inbound_invoice_id), set in its insert
          persist((client) => setInboundStatus(client, inboundId, 'imported'));
        }}
        editingPurchase={editingPurchase}
        onUpdatePurchase={handleUpdatePurchase}
        members={household.members}
        currentMemberId={currentMemberId}
        categories={household.categories.map((c) => c.name)}
        supermarkets={household.supermarkets}
        currency={cur}
        language={lang}
        purchaseHistory={purchases}
        onCreateSupermarket={handleCreateSupermarket}
        onSavePurchase={handleSavePurchase}
        isInvoiceRegistered={isCloud && sb ? (clave) => invoiceAlreadyRegistered(sb, householdId, clave) : undefined}
      />

      <ReceiptDetailModal
        purchase={inspectedPurchase}
        members={household.members}
        currency={cur}
        onClose={() => setInspectedPurchase(null)}
        onEdit={(p) => {
          setInspectedPurchase(null);
          setEditingPurchase(p);
        }}
        onDelete={handleDeletePurchase}
        invoiceFiles={inspectedInbound ? inboundFiles(inspectedInbound) : undefined}
        getInvoiceFileUrl={(f) => (sb ? inboundFileUrl(sb, f.path) : Promise.resolve(null))}
      />

      <AIAssistantDrawer
        isOpen={isAssistantOpen}
        onClose={() => setIsAssistantOpen(false)}
        initialPrompt={assistantInitialPrompt}
        onClearInitialPrompt={() => setAssistantInitialPrompt(null)}
        household={household}
        purchases={purchases}
        shoppingList={shoppingList}
        pantry={pantry}
        predictions={predictions}
      />

      {isEmailInvoicesOpen && sb && (
        <EmailInvoicesSheet
          sb={sb}
          userId={userId}
          householdId={householdId}
          householdName={household.name}
          confirmation={inboundInvoices.find((i) => i.status === 'confirmation' && i.confirmationCode) ?? null}
          onToast={showToast}
          onMailboxChange={setInvoiceMailbox}
          onClose={() => setIsEmailInvoicesOpen(false)}
        />
      )}

      {isShareListOpen && sb && (
        <ShareListSheet
          sb={sb}
          userId={userId}
          householdId={householdId}
          householdName={household.name}
          items={shoppingList}
          onToast={showToast}
          onClose={() => setIsShareListOpen(false)}
        />
      )}

      {isSupermarketMode && (
        <SupermarketMode
          household={household}
          currency={cur}
          items={shoppingList}
          purchases={purchases}
          isOnline={isOnline}
          onToggleItem={handleToggleShoppingItem}
          onOpenScanner={() => setIsScannerOpen(true)}
          onClose={() => setIsSupermarketMode(false)}
        />
      )}


      {isQueueOpen && (
        <AiQueueSheet
          entries={myQueue}
          onReview={(e) => openQueuedReview(e)}
          onRetry={retryQueueEntry}
          onManual={enterQueuedManually}
          onClose={() => setIsQueueOpen(false)}
        />
      )}

      <FileViewerRoot />
    </div>
  );
}
