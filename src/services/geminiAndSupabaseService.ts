// ============================================================================
// Canastica: data client and automatic receipt reading service
// ============================================================================

import { createClient, FunctionsHttpError, SupabaseClient } from '@supabase/supabase-js';
import { tr } from '../lib/i18n';
import { normalizeReceiptProduct, normalizeToBaseUnit } from '../lib/restockEngine';
import {
  reconcileReceipt,
  type ExtractedReceipt,
  type ExtractedReceiptItem,
} from '../../supabase/functions/_shared/receiptExtraction.ts';
import {
  GroceryCategory,
  Household,
  PantryItem,
  Purchase,
  PurchaseItem,
  RestockPrediction,
  ShoppingListItem,
  ALL_CATEGORIES,
} from '../types/grocery';
import { formatCurrency, translateCategory } from '../utils/formatters';
import {
  addDaysIso,
  getCurrentMonthPrefix,
  getPreviousMonthPrefix,
  getTodayIso,
  monthName,
} from '../utils/dates';
import { devLog, setDevStatus, type DevStatus } from '../lib/devConsole';
import { buildPriceComparisons, COMPARISON_WINDOW_DAYS } from '../lib/priceComparison';

export interface CloudConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

// Older builds let testers save keys in the browser; drop anything left behind
try {
  localStorage.removeItem('glasscart_cloud_config_v1');
} catch {
  // ignore storage errors
}

export function getCloudConfig(): CloudConfig {
  return {
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL || '',
    supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || '',
  };
}

let supabaseInstance: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseInstance) return supabaseInstance;
  const cfg = getCloudConfig();
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
    try {
      supabaseInstance = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        realtime: { params: { eventsPerSecond: 10 } },
      });
      return supabaseInstance;
    } catch {
      return null;
    }
  }
  return null;
}

export const AI_FUNCTION_NAME = 'assistant';

let lastGeminiError: string | null = null;

/** Why the last AI call failed, in words the user can act on (null after a success). */
export function getLastGeminiError(): string | null {
  return lastGeminiError;
}

// ---------------------------------------------------------------------------
// Daily AI quota (enforced on the server; mirrored here to show it and disable buttons)
// ---------------------------------------------------------------------------

export interface AiQuota {
  used: number;
  limit: number;
  remaining: number;
  exempt: boolean;
}

let aiQuota: AiQuota | null = null;
const quotaListeners = new Set<() => void>();

export function getAiQuota(): AiQuota | null {
  return aiQuota;
}

export function subscribeAiQuota(listener: () => void): () => void {
  quotaListeners.add(listener);
  return () => quotaListeners.delete(listener);
}

function setAiQuota(next: unknown): void {
  if (!next || typeof next !== 'object') return;
  const q = next as Partial<AiQuota>;
  if (typeof q.limit !== 'number') return;
  aiQuota = {
    used: Number(q.used ?? 0),
    limit: q.limit,
    remaining: Number(q.remaining ?? 0),
    exempt: Boolean(q.exempt),
  };
  quotaListeners.forEach((l) => l());
}

export function hasAiQuotaLeft(): boolean {
  return !aiQuota || aiQuota.exempt || aiQuota.remaining > 0;
}

export function describeAiQuota(q: AiQuota | null): string {
  if (!q) return '';
  if (q.exempt) return tr('Consultas de IA sin límite', 'Unlimited AI requests');
  if (q.remaining <= 0) return tr(`Llegaste al límite de ${q.limit} consultas de IA por hoy. Vuelve a intentarlo mañana.`, `You reached today's limit of ${q.limit} AI requests. Try again tomorrow.`);
  return tr(`Te quedan ${q.remaining} de ${q.limit} consultas de IA hoy`, `${q.remaining} of ${q.limit} AI requests left today`);
}

export async function refreshAiQuota(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { data } = await client.functions.invoke(AI_FUNCTION_NAME, { body: { action: 'quota' } }).catch(() => ({ data: null }));
  if (data?.quota) setAiQuota(data.quota);
}

/** Emails the payee of a settlement (once). Failures are only logged: the settlement is already saved. */
export async function notifySettlementByEmail(settlementId: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { data, error } = await client.functions
    .invoke(AI_FUNCTION_NAME, { body: { action: 'notify-settlement', payload: { settlementId } } })
    .catch((err) => ({ data: null, error: err as Error }));
  if (error || data?.emailStatus !== 'sent') {
    devLog('warn', 'Liquidación', `Correo al receptor: ${data?.emailStatus ?? error?.name ?? 'error'}`, { detail: data?.debug });
  }
}

/** Asks the server whether this account is a developer; only then is the dev console enabled. */
export async function loadDevStatus(): Promise<DevStatus> {
  const client = getSupabaseClient();
  if (!client) {
    setDevStatus(null);
    return { isDeveloper: false };
  }
  const started = performance.now();
  const { data, error } = await client.functions
    .invoke(AI_FUNCTION_NAME, { body: { action: 'dev-status' } })
    .catch((err) => ({ data: null, error: err as Error }));
  if (error) {
    // Usually CORS: this origin is missing from ALLOWED_ORIGINS. Kept for problem reports.
    devLog('error', 'Servidor', `dev-status falló (${error.name}) desde ${window.location.origin}`);
  }
  const status: DevStatus = data?.isDeveloper ? { isDeveloper: true, config: data.config } : { isDeveloper: false };
  setDevStatus(status);
  devLog('info', 'Servidor', 'dev-status', {
    durationMs: Math.round(performance.now() - started),
    detail: status.config,
  });
  return status;
}

const aiBusyMessage = () =>
  tr('El servicio de lectura está ocupado. Inténtalo en unos minutos o regístrala a mano.', 'The reading service is busy. Try again in a few minutes or enter it by hand.');
const aiGenericMessage = () =>
  tr('No se pudo leer la factura en este momento. Inténtalo más tarde o regístrala a mano.', 'The receipt could not be read right now. Try later or enter it by hand.');

// Only fixed Spanish texts reach the UI: never raw server messages, model names or secrets
function describeGeminiError(code: unknown, status?: number): string {
  if (status === 401 || code === 'unauthorized') {
    return tr('Tu sesión expiró; vuelve a iniciar sesión.', 'Your session expired; sign in again.');
  }
  if (code === 'AI_QUOTA') return describeAiQuota(aiQuota) || tr('Llegaste al límite de consultas de IA por hoy. Vuelve a intentarlo mañana.', 'You reached today’s AI limit. Try again tomorrow.');
  if (code === 'too_large') return tr('La imagen es demasiado grande. Prueba con otra foto.', 'The image is too large. Try another photo.');
  if (code === 'busy' || status === 429 || status === 503) return aiBusyMessage();
  if (code === 'offline') return tr('Sin conexión a internet. Revisa tu conexión e inténtalo de nuevo.', 'No internet connection. Check it and try again.');
  return aiGenericMessage();
}

async function invokeGeminiJSON<T>(action: string, payload: Record<string, unknown>): Promise<T | null> {
  const client = getSupabaseClient();
  if (!client) {
    lastGeminiError = null;
    return null;
  }

  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  devLog('info', 'IA', `${action}: enviando`);
  try {
    const { data, error } = await client.functions.invoke(AI_FUNCTION_NAME, {
      body: { action, payload },
    });
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const response = error.context as Response;
        const body = await response.json().catch(() => null);
        setAiQuota(body?.quota);
        lastGeminiError = describeGeminiError(body?.code, response.status);
        devLog('error', 'IA', `${action}: HTTP ${response.status} ${body?.code ?? ''}`, {
          durationMs: elapsed(),
          detail: body,
        });
      } else {
        lastGeminiError = describeGeminiError(navigator.onLine ? 'internal' : 'offline');
        devLog('error', 'IA', `${action}: ${error.name}`, { durationMs: elapsed(), detail: error.message });
      }
      return null;
    }
    setAiQuota(data?.quota);
    if (data?.error) {
      lastGeminiError = describeGeminiError(data.code);
      devLog('error', 'IA', `${action}: ${data.code}`, { durationMs: elapsed(), detail: data });
      return null;
    }
    lastGeminiError = null;
    devLog('success', 'IA', `${action}: OK`, { durationMs: elapsed(), detail: data?.debug });
    return data as T;
  } catch (err) {
    lastGeminiError = describeGeminiError(navigator.onLine ? 'internal' : 'offline');
    devLog('error', 'IA', `${action}: excepción`, { durationMs: elapsed(), detail: String(err) });
    return null;
  }
}

export type ScannedReceiptItem = Omit<ExtractedReceiptItem, 'category' | 'baseUnit'> & {
  category: GroceryCategory;
  baseUnit: 'ml' | 'g' | 'units';
  isShared: boolean;
};

export type ScannedReceiptResult = Omit<ExtractedReceipt, 'items' | 'blurryAdvice'> & {
  blurryAdvice?: string;
  /** The AI could not be reached (busy, quota, offline): worth queueing instead of retaking the photo */
  aiUnavailable?: boolean;
  items: ScannedReceiptItem[];
};

const VALID_CATEGORIES: GroceryCategory[] = ALL_CATEGORIES;

/** Downscales big camera photos before reading them: faster upload, fewer failures. */
export async function shrinkImageDataUrl(dataUrl: string, maxSide = 2000, quality = 0.85): Promise<string> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    if (!blob.type.startsWith('image/') || blob.type === 'image/svg+xml') return dataUrl;
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && blob.size < 1_500_000 && blob.type === 'image/jpeg') return dataUrl;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return dataUrl;
  }
}

export async function scanReceiptImageWithAI(
  originalDataUrl: string,
  language: 'es' | 'en' = 'es'
): Promise<ScannedReceiptResult> {
  if (!hasAiQuotaLeft()) {
    return {
      isBlurry: true,
      aiUnavailable: true,
      blurryAdvice: describeAiQuota(aiQuota),
      supermarket: '',
      purchaseDate: getTodayIso(),
      dateSource: 'none',
      discounts: 0,
      taxes: 0,
      receiptTotal: 0,
      items: [],
    };
  }
  const shrinkStart = performance.now();
  const base64DataUrl = await shrinkImageDataUrl(originalDataUrl);
  devLog('info', 'Escaneo', 'Imagen preparada', {
    durationMs: Math.round(performance.now() - shrinkStart),
    detail: { originalChars: originalDataUrl.length, sentChars: base64DataUrl.length },
  });
  const base64Clean = base64DataUrl.includes(',')
    ? base64DataUrl.split(',')[1]
    : base64DataUrl;
  const mimeMatch = base64DataUrl.match(/data:(.*?);base64/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  const aiResult = await invokeGeminiJSON<Partial<ExtractedReceipt>>('scan-receipt', {
    base64Image: base64Clean,
    mimeType,
    language,
  });

  if (aiResult && (aiResult.isBlurry || Array.isArray(aiResult.items))) {
    // The Edge Function already reconciles; running it again is idempotent
    const reconciled = reconcileReceipt(aiResult);
    devLog(reconciled.isBlurry ? 'warn' : 'success', 'Escaneo', reconciled.isBlurry
      ? 'La IA no pudo leer la factura'
      : `${reconciled.items.length} productos, total ${reconciled.receiptTotal}, fecha ${reconciled.purchaseDate || '—'} (${reconciled.dateSource})`,
    { detail: reconciled.validation });
    return {
      ...reconciled,
      blurryAdvice: reconciled.blurryAdvice ?? undefined,
      items: reconciled.items.map((it) => ({
        ...it,
        category: VALID_CATEGORIES.includes(it.category as GroceryCategory)
          ? (it.category as GroceryCategory)
          : normalizeReceiptProduct(it.normalizedName).category,
        isShared: true,
      })),
    };
  }

  return {
    isBlurry: true,
    aiUnavailable: true,
    blurryAdvice: getLastGeminiError() ?? aiGenericMessage(),
    supermarket: '',
    purchaseDate: getTodayIso(),
    dateSource: 'none',
    discounts: 0,
    taxes: 0,
    receiptTotal: 0,
    items: [],
  };
}

export interface ParsedShoppingInputItem {
  name: string;
  canonicalName: string;
  category: GroceryCategory;
  quantity: number;
  unit: string;
  /** Place of purchase when the text mentions one */
  store?: string;
}

export const MAX_SHOPPING_TEXT_CHARS = 300;

export async function parseNaturalLanguageShoppingInput(
  rawInput: string,
  language: 'es' | 'en' = 'es'
): Promise<ParsedShoppingInputItem[]> {
  const aiItems = await parseShoppingInputWithAI(rawInput, language);
  return aiItems && aiItems.length > 0 ? aiItems : parseShoppingInputLocally(rawInput);
}

/** Items read by the AI, or null when the AI could not be reached (busy, quota, offline). */
export async function parseShoppingInputWithAI(
  rawInput: string,
  language: 'es' | 'en' = 'es'
): Promise<ParsedShoppingInputItem[] | null> {
  const trimmed = rawInput.trim().slice(0, MAX_SHOPPING_TEXT_CHARS);
  if (!trimmed) return [];
  if (!hasAiQuotaLeft()) return null;
  const aiParsed = await invokeGeminiJSON<{ items?: ParsedShoppingInputItem[] }>('parse-shopping-input', {
    text: trimmed,
    language,
  });
  if (!aiParsed) return getSupabaseClient() ? null : [];
  return (aiParsed.items ?? [])
    .filter((it) => VALID_CATEGORIES.includes(it.category))
    .map((it) => ({ ...it, store: it.store?.trim() || undefined }));
}

/** Simple splitter by commas and "y", used without AI. */
export function parseShoppingInputLocally(rawInput: string): ParsedShoppingInputItem[] {
  const trimmed = rawInput.trim().slice(0, MAX_SHOPPING_TEXT_CHARS);
  if (!trimmed) return [];

  // "…, pan y detergente en Palí": a capitalized place at the end applies to the whole list
  const storeMatch = trimmed.match(/\s+(?:en|del|de la|at)\s+(?:el\s+|la\s+)?([A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑáéíóúñ'&. -]{1,30})$/);
  const listStore = storeMatch?.[1].trim();
  const listText = storeMatch ? trimmed.slice(0, storeMatch.index) : trimmed;

  const segments = listText
    .split(/(?:,|;|\by\b|\band\b|\be\b|\+)/i)
    .map((s) => s.trim())
    .filter(Boolean);

  return segments.map((segment) => {
    const qtyUnitMatch = segment.match(
      /^(\d+(?:\.\d+)?)\s*(litros?|liters?|l|ml|kg|kilos?|g|gramos?|grams?|gal|galones?|bolsas?|botellas?|paquetes?|cajas?|unidades?|unid|cartones?|docenas?|lbs?|oz)?\s*(?:de|of)?\s+(.+)$/i
    );

    let quantity = 1;
    let unit = 'unid';
    let itemText = segment;

    if (qtyUnitMatch) {
      quantity = parseFloat(qtyUnitMatch[1]) || 1;
      const rawUnit = (qtyUnitMatch[2] || '').toLowerCase();
      if (/litro|liter|^l$/i.test(rawUnit)) unit = 'L';
      else if (/^ml$/i.test(rawUnit)) unit = 'ml';
      else if (/kg|kilo/i.test(rawUnit)) unit = 'kg';
      else if (/^g$|gram/i.test(rawUnit)) unit = 'g';
      else if (/gal/i.test(rawUnit)) unit = 'gal';
      else if (rawUnit) unit = rawUnit;
      itemText = qtyUnitMatch[3].trim();
    }

    const cleanName = itemText.replace(/(^|[\s(/-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
    const norm = normalizeReceiptProduct(cleanName);

    if (unit === 'unid') {
      if (norm.baseUnit === 'ml') unit = 'L';
      else if (norm.baseUnit === 'g' && /pollo|carne|aguacate|arroz|banan/i.test(cleanName)) unit = 'kg';
    }

    return {
      name: cleanName,
      canonicalName: norm.canonicalName,
      category: norm.category,
      quantity,
      unit,
      ...(listStore ? { store: listStore } : {}),
    };
  });
}

export function matchPurchasedItemsToShoppingList(
  uncheckedList: ShoppingListItem[],
  purchasedItems: PurchaseItem[]
): {
  shoppingListItemId: string;
  shoppingListName: string;
  matchedReceiptItemName: string;
}[] {
  const matches: {
    shoppingListItemId: string;
    shoppingListName: string;
    matchedReceiptItemName: string;
  }[] = [];

  for (const listItem of uncheckedList) {
    if (listItem.isChecked) continue;
    const listCanonical = (
      listItem.canonicalName || normalizeReceiptProduct(listItem.name).canonicalName
    ).toLowerCase();
    const listTokens = listItem.name
      .toLowerCase()
      .replace(/[^a-záéíóúñ0-9\s]/g, '')
      .split(/\s+/)
      .filter((w) => w.length > 2);

    const matchedPurchaseItem = purchasedItems.find((pItem) => {
      const pCanonical = pItem.canonicalName.toLowerCase();
      if (listCanonical && pCanonical && listCanonical === pCanonical) {
        return true;
      }
      const pNameLower = `${pItem.normalizedName} ${pItem.rawReceiptName} ${pItem.canonicalName}`.toLowerCase();
      if (pNameLower.includes(listCanonical) || listCanonical.includes(pCanonical)) {
        return true;
      }
      return listTokens.some((tok) => pNameLower.includes(tok));
    });

    if (matchedPurchaseItem) {
      matches.push({
        shoppingListItemId: listItem.id,
        shoppingListName: listItem.name,
        matchedReceiptItemName: matchedPurchaseItem.normalizedName,
      });
    }
  }

  return matches;
}

export function generateHouseholdAIInsights(
  purchases: Purchase[],
  household: Household,
  predictions: RestockPrediction[]
): {
  headline: string;
  suggestion: string;
  budgetPct: number;
  snackDeltaPct: number;
} {
  const lang = household.language || 'es';
  const cur = household.currency || 'CRC';
  const currentMonthPrefix = getCurrentMonthPrefix();
  const prevMonthPrefix = getPreviousMonthPrefix();

  const currentMonthPurchases = purchases.filter((p) =>
    p.purchaseDate.startsWith(currentMonthPrefix)
  );
  const prevMonthPurchases = purchases.filter((p) =>
    p.purchaseDate.startsWith(prevMonthPrefix)
  );

  const currentSpent = currentMonthPurchases.reduce((sum, p) => sum + p.totalAmount, 0);
  const budgetPct = Math.round((currentSpent / Math.max(1, household.monthlyBudget)) * 100);

  const currentSnacks = currentMonthPurchases
    .flatMap((p) => p.items)
    .filter((i) => i.category === 'Snacks')
    .reduce((sum, i) => sum + i.totalPrice, 0);

  const prevSnacks = prevMonthPurchases
    .flatMap((p) => p.items)
    .filter((i) => i.category === 'Snacks')
    .reduce((sum, i) => sum + i.totalPrice, 0);

  const snackDeltaPct =
    prevSnacks > 0 ? Math.round(((currentSnacks - prevSnacks) / prevSnacks) * 100) : 0;

  const urgentRestocks = predictions.filter(
    (p) => p.estimatedDaysRemaining <= household.restockAlertDays
  );

  // Biggest category this month, used for a data-driven tip
  const categoryTotals = new Map<string, number>();
  currentMonthPurchases
    .flatMap((p) => p.items)
    .forEach((i) => categoryTotals.set(i.category, (categoryTotals.get(i.category) || 0) + i.totalPrice));
  const topCategory = Array.from(categoryTotals.entries()).sort((x, y) => y[1] - x[1])[0];
  const urgentNames = urgentRestocks.map((u) => u.canonicalName).slice(0, 2);
  const daysLeft = Math.max(0, Math.round(urgentRestocks[0]?.estimatedDaysRemaining ?? 0));

  if (lang === 'en') {
    const headline =
      purchases.length === 0
        ? 'Scan your first receipt to start tracking your monthly grocery budget.'
        : snackDeltaPct > 0
        ? `You've used ${budgetPct}% of your ${formatCurrency(household.monthlyBudget, cur)} monthly budget (${formatCurrency(currentSpent, cur)} spent); snack spending is up ${snackDeltaPct}% vs. last month.`
        : `You've used ${budgetPct}% of your ${formatCurrency(household.monthlyBudget, cur)} monthly budget (${formatCurrency(currentSpent, cur)} spent).`;
    const suggestion =
      urgentNames.length > 0
        ? `Plan your next trip: ${urgentNames.join(' & ')} will run out in ~${daysLeft} days.`
        : topCategory
        ? `Your biggest category this month is ${topCategory[0]} (${formatCurrency(topCategory[1], cur)}). Compare prices in Analytics before your next purchase.`
        : 'The more receipts you scan, the better the restock predictions get.';
    return { headline, suggestion, budgetPct, snackDeltaPct };
  }

  const headline =
    purchases.length === 0
      ? 'Escanea tu primera factura para empezar a controlar el presupuesto del mes.'
      : snackDeltaPct > 0
      ? `Llevas el ${budgetPct}% del presupuesto mensual (${formatCurrency(currentSpent, cur)} de ${formatCurrency(household.monthlyBudget, cur)}); el gasto en snacks subió ${snackDeltaPct}% respecto al mes pasado.`
      : `Llevas el ${budgetPct}% del presupuesto mensual (${formatCurrency(currentSpent, cur)} de ${formatCurrency(household.monthlyBudget, cur)})${budgetPct < 100 ? `, con un margen del ${100 - budgetPct}% para fin de mes` : ''}.`;

  const suggestion =
    urgentNames.length > 0
      ? `Planea tu próxima compra: ${urgentNames.join(' y ')} se ${urgentNames.length > 1 ? 'acaban' : 'acaba'} en ~${daysLeft} días.`
      : topCategory
      ? `Tu categoría con más gasto este mes es ${translateCategory(topCategory[0] as GroceryCategory)} (${formatCurrency(topCategory[1], cur)}). Revisa el comparador de precios antes de tu próxima compra.`
      : 'Mientras más facturas escanees, más precisas serán las predicciones de reposición.';

  return { headline, suggestion, budgetPct, snackDeltaPct };
}

export async function answerHouseholdQuestion(
  question: string,
  context: {
    household: Household;
    purchases: Purchase[];
    shoppingList: ShoppingListItem[];
    pantry: PantryItem[];
    predictions: RestockPrediction[];
  }
): Promise<string> {
  const q = question
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
  const cur = context.household.currency || 'CRC';
  const lang = context.household.language || 'es';
  const en = lang === 'en';
  const has = (...words: string[]) => words.some((w) => q.includes(w));
  const money = (v: number) => `**${formatCurrency(v, cur)}**`;
  const thisMonth = getCurrentMonthPrefix();
  const lastMonth = getPreviousMonthPrefix();
  const sumMonth = (prefix: string, filter?: (i: PurchaseItem) => boolean) =>
    context.purchases
      .filter((p) => p.purchaseDate.startsWith(prefix))
      .flatMap((p) => p.items)
      .filter((i) => (filter ? filter(i) : true))
      .reduce((s, i) => s + i.totalPrice, 0);

  // 1. Spending on a category ("¿Cuánto gastamos en carne?")
  const CATEGORY_WORDS: [GroceryCategory, string[]][] = [
    ['Meat & Poultry', ['carne', 'pollo', 'cerdo', 'meat', 'chicken', 'beef', 'pork']],
    ['Dairy & Eggs', ['leche', 'lacteo', 'queso', 'huevo', 'dairy', 'milk', 'cheese', 'egg']],
    ['Produce', ['fruta', 'verdura', 'vegetal', 'fruit', 'vegetable', 'produce']],
    ['Bakery', ['panaderia', ' pan', 'bread', 'bakery']],
    ['Beverages', ['bebida', 'cafe', 'drink', 'coffee', 'beverage']],
    ['Snacks', ['snack', 'golosina', 'dulce', 'candy']],
    ['Cleaning & Home', ['limpieza', 'detergente', 'cleaning']],
    ['Personal Care', ['cuidado personal', 'higiene', 'personal care']],
    ['Hardware & Tools', ['ferreteria', 'herramienta', 'hardware', 'tool']],
    ['Technology', ['tecnologia', 'electronica', 'technology', 'electronics']],
    ['Clothing & Shoes', ['ropa', 'zapato', 'clothing', 'clothes', 'shoes']],
    ['Pharmacy & Health', ['farmacia', 'medicina', 'salud', 'pharmacy', 'medicine', 'health']],
  ];
  const asksSpend = has('cuanto', 'gast', 'how much', 'spend', 'spent');
  const category = CATEGORY_WORDS.find(([, words]) => words.some((w) => q.includes(w)))?.[0];
  if (asksSpend && category) {
    const inCat = (i: PurchaseItem) => i.category === category;
    const now = sumMonth(thisMonth, inCat);
    const before = sumMonth(lastMonth, inCat);
    const name = translateCategory(category, lang);
    const top = context.purchases
      .filter((p) => p.purchaseDate.startsWith(thisMonth))
      .flatMap((p) => p.items)
      .filter(inCat)
      .sort((a, b) => b.totalPrice - a.totalPrice)
      .slice(0, 3);
    const lines = top.map((i) => `• ${i.normalizedName} (${i.supermarket}): ${money(i.totalPrice)}`).join('\n');
    return en
      ? `**${name}**: ${money(now)} in ${monthName(thisMonth, 'en')} and ${money(before)} in ${monthName(lastMonth, 'en')}.` +
          (lines ? `\n\nTop items this month:\n${lines}` : '')
      : `**${name}**: ${money(now)} en ${monthName(thisMonth, 'es')} y ${money(before)} en ${monthName(lastMonth, 'es')}.` +
          (lines ? `\n\nLo más caro este mes:\n${lines}` : '');
  }

  // 2. Most expensive purchase of the year
  if (has('cara', 'caro', 'grande', 'mayor', 'expensive', 'biggest', 'largest')) {
    const year = getTodayIso().slice(0, 4);
    const sorted = context.purchases
      .filter((p) => p.purchaseDate.startsWith(year))
      .sort((a, b) => b.totalAmount - a.totalAmount);
    const top = sorted[0];
    if (!top) return en ? 'There are no purchases this year yet.' : 'Aún no hay compras este año.';
    const buyer = context.household.members.find((m) => m.id === top.createdBy)?.name || (en ? 'a member' : 'un miembro');
    const items = top.items
      .slice()
      .sort((a, b) => b.totalPrice - a.totalPrice)
      .slice(0, 3)
      .map((i) => `• ${i.normalizedName}: ${money(i.totalPrice)}`)
      .join('\n');
    return en
      ? `Most expensive purchase of ${year}: ${money(top.totalAmount)} at **${top.supermarket}** on ${top.purchaseDate}, paid by ${buyer}.` +
          (items ? `\n\n${items}` : '')
      : `La compra más cara de ${year}: ${money(top.totalAmount)} en **${top.supermarket}** el ${top.purchaseDate}, pagó ${buyer}.` +
          (items ? `\n\n${items}` : '');
  }

  // 3. Where something is cheapest, from the household's own receipts
  if (has('barat', 'ahorr', 'compar', 'cheap', 'save', 'where')) {
    const fold = (v: string) => v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const comparisons = buildPriceComparisons(context.purchases).filter((c) => c.stores.length > 1);
    const mentioned = comparisons.filter((c) => q.includes(fold(c.name)));
    const pick = (mentioned.length > 0 ? mentioned : comparisons).slice(0, 4);
    if (pick.length === 0) {
      return en
        ? 'I need the same product bought in two stores to compare prices.'
        : 'Necesito el mismo producto comprado en dos tiendas para comparar.';
    }
    const lines = pick
      .map((c) => {
        const dearest = c.stores[c.stores.length - 1];
        return (
          `• **${c.name}**: ${c.cheapest.store} ${money(c.cheapest.avgPrice)}/${c.unitLabel}` +
          (dearest && dearest.store !== c.cheapest.store ? ` (${dearest.store} ${formatCurrency(dearest.avgPrice, cur)})` : '')
        );
      })
      .join('\n');
    return en
      ? `Cheapest store, last ${COMPARISON_WINDOW_DAYS} days:\n${lines}`
      : `Dónde sale más barato (últimos ${COMPARISON_WINDOW_DAYS} días):\n${lines}`;
  }

  // 4. Running out / expiring
  if (has('agot', 'acab', 'falta', 'repon', 'venc', 'despensa', 'low', 'run', 'soon', 'expir')) {
    const days = (n: number) => Math.max(0, Math.round(n));
    const low = context.predictions
      .slice(0, 4)
      .map((r) => `• **${r.canonicalName}**: ~${days(r.estimatedDaysRemaining)} ${en ? 'days' : 'días'}`)
      .join('\n');
    const exp = context.pantry
      .filter((p) => p.status !== 'ran_out' && p.estimatedExpiryDate <= addDaysIso(getTodayIso(), 4))
      .slice(0, 4)
      .map((p) => `• **${p.name}**: ${p.estimatedExpiryDate}`)
      .join('\n');
    if (!low && !exp) return en ? 'Nothing is about to run out.' : 'Nada está por acabarse.';
    return [low && (en ? `**Running out soon**\n${low}` : `**Se acaba pronto**\n${low}`), exp && (en ? `**Expiring soon**\n${exp}` : `**Vence pronto**\n${exp}`)]
      .filter(Boolean)
      .join('\n\n');
  }

  // Fallback: this month's summary
  const nowTotal = context.purchases
    .filter((p) => p.purchaseDate.startsWith(thisMonth))
    .reduce((s, p) => s + p.totalAmount, 0);
  const pct = Math.round((nowTotal / Math.max(1, context.household.monthlyBudget)) * 100);
  const urgent = context.predictions[0];
  return en
    ? `${monthName(thisMonth, 'en')}: ${money(nowTotal)} of ${money(context.household.monthlyBudget)} (${pct}%).` +
        (urgent ? `\nRuns out first: **${urgent.canonicalName}**.` : '') +
        `\n\nTry: "How much did we spend on meat?" or "Where is milk cheapest?"`
    : `${monthName(thisMonth, 'es')}: ${money(nowTotal)} de ${money(context.household.monthlyBudget)} (${pct}%).` +
        (urgent ? `\nSe acaba primero: **${urgent.canonicalName}**.` : '') +
        `\n\nPrueba: "¿Cuánto gastamos en carne?" o "¿Dónde sale más barata la leche?"`;
}

export { normalizeToBaseUnit, normalizeReceiptProduct };
