import React, { useEffect, useRef, useState } from 'react';
import { tr } from '../lib/i18n';
import { DateInput } from './ui/DateInput';
import { openFileViewer } from '../lib/fileViewer';
import { enhanceReceiptPhoto } from '../lib/receiptEnhance';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  FileWarning,
  PencilLine,
  Plus,
  RefreshCw,
  ScanLine,
  Sparkles,
  Store,
  Trash2,
  Upload,
  FileStack,
} from 'lucide-react';
import {
  normalizeReceiptProduct,
  normalizeToBaseUnit,
  describeAiQuota,
  getSupabaseClient,
  scanReceiptImageWithAI,
  type ScannedReceiptResult,
} from '../services/geminiAndSupabaseService';
import {
  askNotificationPermission,
  enqueueAiRequest,
  removeAiQueueEntry,
  updateAiQueueEntry,
  withAiTimeout,
} from '../lib/aiQueue';
import { useAiQuota } from '../lib/useAiQuota';
import { openReportProblem } from '../lib/reportProblem';
import {
  CurrencyCode,
  GroceryCategory,
  HouseholdMember,
  LanguageCode,
  Purchase,
  PurchaseItem,
  SupermarketStore,
  SupermarketType,
  PurchaseType,
  PURCHASE_TYPES,
  SUPERMARKET_TYPES,
  inferPurchaseType,
  defaultCategoryFor,
} from '../types/grocery';
import { formatCurrency, translateCategory, translateStoreType } from '../utils/formatters';
import { getTodayIso } from '../utils/dates';
import { applyReceiptMemory, buildReceiptMemory } from '../lib/receiptMemory';
import { Sheet } from './ui/Sheet';
import { Button, Field, FormSection, MoneyInput, Segmented, SelectInput, Stepper, Switch, TextInput, UnitSelect } from './ui/Form';
import { normalizeUnit } from '../lib/units';
import { isElectronicInvoiceFile, parseElectronicInvoiceXml } from '../lib/electronicInvoice';
import { parseHaciendaAnswer, parseInvoiceHeader } from '../lib/invoiceHeader';
import type { DigitalInvoiceBundle } from '../services/inboundInvoicesService';
import { receiptFileKind } from '../utils/receiptFile';

interface EditableDraftItem {
  id: string;
  rawReceiptName: string;
  normalizedName: string;
  canonicalName: string;
  category: GroceryCategory;
  quantity: number;
  unit: string;
  unitPrice: number;
  grossPrice: number;      // line amount before the item's promo
  discount: number;        // promo attached to this item (positive)
  discountLabel?: string | null;
  totalPrice: number;      // what was actually paid for the line (gross - discount)
  barcode?: string | null;
  pricingMode?: 'unit' | 'multi' | 'weight';
  needsReview?: boolean;
  reviewReasons?: string[];
  learnedFromHistory?: boolean;
  isShared: boolean;
  assignedTo?: string;
}

interface ReceiptScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  members: HouseholdMember[];
  currentMemberId: string;
  categories: GroceryCategory[];
  supermarkets: SupermarketStore[];
  currency: CurrencyCode;
  language: LanguageCode;
  purchaseHistory?: Purchase[];
  onCreateSupermarket: (store: Omit<SupermarketStore, 'id'>) => void;
  onSavePurchase: (purchase: Purchase, digital?: DigitalInvoiceBundle) => void;
  /** Cloud only: true when the household already has this Hacienda key */
  isInvoiceRegistered?: (clave: string) => Promise<boolean>;
  /** When set, the modal opens on the confirmation step to edit this saved receipt */
  editingPurchase?: Purchase | null;
  onUpdatePurchase?: (purchase: Purchase) => void;
  /** Household the AI queue entries belong to */
  householdId?: string;
  /** A queued receipt the AI already read: the modal opens on its review step */
  /** A queued receipt: its AI result to review, or (manual) only the photo to type the items by hand */
  queuedScan?: { id: string; dataUrl: string; result?: ScannedReceiptResult; manual?: boolean } | null;
  /** Called after a queued receipt is saved */
  onQueuedScanSaved?: (queueId: string) => void;
}

type DateSource = 'printed' | 'clave' | 'none';

function purchaseToDraftItems(purchase: Purchase): EditableDraftItem[] {
  return purchase.items.map((it) => ({
    id: it.id,
    rawReceiptName: it.rawReceiptName,
    normalizedName: it.normalizedName,
    canonicalName: it.canonicalName,
    category: it.category,
    quantity: it.quantity,
    unit: it.unit,
    unitPrice: it.unitPrice,
    // Saved lines keep only the net amount, so any promo is already inside it
    grossPrice: it.totalPrice,
    discount: 0,
    totalPrice: it.totalPrice,
    isShared: it.isShared,
    assignedTo: it.assignedTo,
  }));
}

/** Receipt-level discount = all discounts minus the per-item promos folded into the line totals. */
function receiptLevelDiscount(purchase: Purchase): number {
  const lineTotals = purchase.items.reduce((s, it) => s + it.totalPrice, 0);
  const itemPromos = Math.max(0, purchase.subtotal - lineTotals);
  return Math.max(0, Math.round(purchase.discounts - itemPromos));
}

function purchaseHasTaxIncluded(purchase: Purchase): boolean {
  return (
    purchase.taxes === 0 ||
    Boolean(purchase.notes?.includes('IVA incluido')) ||
    Math.abs(purchase.subtotal - purchase.discounts - purchase.totalAmount) <= 2
  );
}

export const ReceiptScannerModal: React.FC<ReceiptScannerModalProps> = ({
  isOpen,
  onClose,
  members,
  currentMemberId,
  categories,
  supermarkets,
  currency,
  language,
  purchaseHistory = [],
  onCreateSupermarket,
  onSavePurchase,
  isInvoiceRegistered,
  editingPurchase = null,
  onUpdatePurchase,
  householdId = '',
  queuedScan = null,
  onQueuedScanSaved,
}) => {
  const isEditing = Boolean(editingPurchase);
  const aiQuota = useAiQuota();
  const aiAvailable = !aiQuota || aiQuota.exempt || aiQuota.remaining > 0;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const digitalInputRef = useRef<HTMLInputElement | null>(null);
  // Files of a digital invoice imported by hand, saved with the purchase
  const [digitalBundle, setDigitalBundle] = useState<DigitalInvoiceBundle | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<'upload' | 'scanning' | 'blurry_error' | 'ai_unavailable' | 'queued' | 'confirm'>(
    editingPurchase ? 'confirm' : 'upload'
  );
  const [aiUnavailableReason, setAiUnavailableReason] = useState<'slow' | 'down'>('slow');
  // Scan still running after the time limit: its result is used if the user is still waiting
  const lateScanRef = useRef<{ dataUrl: string; queueId: string | null; waiting: boolean } | null>(null);
  const [scanStageText, setScanStageText] = useState(() => tr('Leyendo tu factura…', 'Reading your receipt…'));
  const [blurryAdvice, setBlurryAdvice] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Confirmation card editable fields
  const [supermarket, setSupermarket] = useState(
    editingPurchase?.supermarket ?? supermarkets[0]?.name ?? ''
  );
  const [purchaseDate, setPurchaseDate] = useState(editingPurchase?.purchaseDate ?? getTodayIso());
  const [dateSource, setDateSource] = useState<DateSource>('printed');
  const [paidByMemberId, setPaidByMemberId] = useState(editingPurchase?.createdBy ?? currentMemberId);
  // null = follow the store and the items; set once the user picks one
  const [purchaseTypeChoice, setPurchaseTypeChoice] = useState<PurchaseType | null>(editingPurchase?.purchaseType ?? null);
  const [discounts, setDiscounts] = useState(editingPurchase ? receiptLevelDiscount(editingPurchase) : 0);
  const [taxes, setTaxes] = useState(editingPurchase?.taxes ?? 0);
  const [receiptGrandTotal, setReceiptGrandTotal] = useState(editingPurchase?.totalAmount ?? 0);
  const [taxesIncluded, setTaxesIncluded] = useState(
    editingPurchase ? purchaseHasTaxIncluded(editingPurchase) : true
  );
  const [scanWarnings, setScanWarnings] = useState<string[]>([]);
  const [wasRepaired, setWasRepaired] = useState(false);
  const [receiptImageUrl, setReceiptImageUrl] = useState(editingPurchase?.receiptImageUrl ?? '');
  const [failedImageUrl, setFailedImageUrl] = useState('');
  const [draftItems, setDraftItems] = useState<EditableDraftItem[]>(
    editingPurchase ? purchaseToDraftItems(editingPurchase) : []
  );
  const purchaseType: PurchaseType =
    purchaseTypeChoice ??
    inferPurchaseType(
      supermarkets.find((st) => st.name === supermarket)?.type,
      draftItems.map((d) => d.category)
    );

  // Inline custom supermarket creator
  const [showNewStoreForm, setShowNewStoreForm] = useState(false);
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreType, setNewStoreType] = useState<SupermarketType>('Abastecedor / Pulpería');
  const [newStoreLocation, setNewStoreLocation] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [expandNewest, setExpandNewest] = useState(false);

  // "Agregar producto" opens the new row ready to type
  useEffect(() => {
    if (!expandNewest || draftItems.length === 0) return;
    const last = draftItems[draftItems.length - 1];
    setExpandedIds((prev) => new Set(prev).add(last.id));
    setExpandNewest(false);
  }, [expandNewest, draftItems]);

  // A receipt the queue already read opens straight on its review
  useEffect(() => {
    if (queuedScan?.manual) startManual(queuedScan.dataUrl);
    else if (queuedScan?.result) applyScanResult(queuedScan.result, queuedScan.dataUrl);
    // Only once per queued receipt (the modal is keyed by it)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!isOpen) return null;

  const runSimulatedScanSequence = async (callback: () => Promise<void> | void) => {
    setStep('scanning');
    setScanStageText(tr('Leyendo tu factura…', 'Reading your receipt…'));
    await callback();
  };

  /**
   * "Importar factura digital": any mix of the invoice XML, Hacienda's response XML, the PDF or a photo.
   * The XML is read exactly (no AI); without it the PDF or photo goes to the AI. All files are kept.
   */
  const handleDigitalFiles = async (list: File[]) => {
    setDigitalBundle(null);
    let factura: { file: File; xml: string } | null = null;
    let respuesta: { file: File; status: string } | null = null;
    let pdf: File | null = null;
    let image: File | null = null;
    for (const file of list) {
      if (isElectronicInvoiceFile(file)) {
        const xml = await file.text();
        const answer = parseHaciendaAnswer(xml);
        if (answer) respuesta = { file, status: answer.status.toLowerCase() };
        else if (!factura && parseInvoiceHeader(xml)) factura = { file, xml };
      } else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) pdf = pdf ?? file;
      else if (file.type.startsWith('image/')) image = image ?? file;
    }
    const fail = (text: string) => {
      setBlurryAdvice(text);
      setFailedImageUrl('');
      setStep('blurry_error');
    };
    if (factura) {
      const header = parseInvoiceHeader(factura.xml);
      const parsed = parseElectronicInvoiceXml(factura.xml);
      if (!header || !parsed) return fail(tr('No pudimos leer ese XML de factura.', 'That invoice XML could not be read.'));
      if (header.clave && isInvoiceRegistered && (await isInvoiceRegistered(header.clave).catch(() => false))) {
        return fail(tr('Esta factura ya está registrada en el hogar.', 'This invoice is already in the household.'));
      }
      setDigitalBundle({
        id: crypto.randomUUID(),
        factura: factura.file,
        respuesta: respuesta?.file,
        pdf: pdf ?? undefined,
        clave: header.clave || null,
        issuer: header.issuerTradeName || header.issuerName || null,
        total: header.total || null,
        issuedAt: header.issuedDate || null,
        haciendaStatus: respuesta?.status ?? null,
      });
      const bytes = new TextEncoder().encode(factura.xml);
      let binary = '';
      bytes.forEach((b) => (binary += String.fromCharCode(b)));
      applyScanResult(parsed, `data:application/xml;base64,${btoa(binary)}`);
      return;
    }
    if (pdf) {
      // Keep the PDF (and response, if any) with the purchase; the AI reads the PDF
      setDigitalBundle({ id: crypto.randomUUID(), pdf, respuesta: respuesta?.file, haciendaStatus: respuesta?.status ?? null });
      handleFileUpload(pdf);
      return;
    }
    if (image) return handleFileUpload(image);
    if (respuesta) {
      return fail(tr('Ese XML es la respuesta de Hacienda. Agrega también el XML de la factura o el PDF.', 'That XML is Hacienda’s response. Add the invoice XML or the PDF too.'));
    }
    fail(tr('No encontramos una factura en esos archivos. Usa el XML, el PDF o una foto.', 'No invoice found in those files. Use the XML, the PDF or a photo.'));
  };

  const handleFileUpload = (file: File) => {
    // Hacienda electronic invoice XML: read exactly, no AI needed
    if (isElectronicInvoiceFile(file)) {
      file.text().then((xml) => {
        const parsed = parseElectronicInvoiceXml(xml);
        if (!parsed) {
          setBlurryAdvice(tr('Este archivo XML no parece una factura electrónica. Sube el XML de la factura (no el de la respuesta de Hacienda), un PDF o una foto.', 'This XML file does not look like an electronic invoice. Upload the invoice XML (not Hacienda’s response), a PDF or a photo.'));
          setFailedImageUrl('');
          setStep('blurry_error');
          return;
        }
        const bytes = new TextEncoder().encode(xml);
        let binary = '';
        bytes.forEach((b) => (binary += String.fromCharCode(b)));
        applyScanResult(parsed, `data:application/xml;base64,${btoa(binary)}`);
      });
      return;
    }
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') {
      setBlurryAdvice(tr('Ese tipo de archivo no se puede leer. Usa una foto, un PDF o el XML de la factura electrónica.', 'That file type cannot be read. Use a photo, a PDF or the e-invoice XML.'));
      setFailedImageUrl('');
      setStep('blurry_error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const original = reader.result as string;
      runSimulatedScanSequence(async () => {
        // Crop the paper and sharpen the text before reading (photos only)
        const { dataUrl } = await enhanceReceiptPhoto(original);
        lateScanRef.current = null;
        const timed = await withAiTimeout(scanReceiptImageWithAI(dataUrl, language));
        if (timed.timedOut) {
          // Too slow: offer the queue or manual entry, but keep listening for the answer
          const pending = { dataUrl, queueId: null as string | null, waiting: true };
          lateScanRef.current = pending;
          setFailedImageUrl(dataUrl);
          setAiUnavailableReason('slow');
          setStep('ai_unavailable');
          timed.late.then((late) => {
            const ok = !late.isBlurry && !late.aiUnavailable;
            if (pending.queueId) {
              if (ok) updateAiQueueEntry(pending.queueId, { status: 'ready', result: late });
            } else if (pending.waiting && lateScanRef.current === pending) {
              lateScanRef.current = null;
              if (ok) applyScanResult(late, dataUrl);
            }
          });
          return;
        }
        const result = timed.value;
        if (result.aiUnavailable) {
          setFailedImageUrl(dataUrl);
          setBlurryAdvice(result.blurryAdvice || '');
          setAiUnavailableReason('down');
          setStep('ai_unavailable');
          return;
        }
        applyScanResult(result, dataUrl);
      });
    };
    reader.readAsDataURL(file);
  };

  const handleQueueReceipt = () => {
    const dataUrl = failedImageUrl;
    if (!dataUrl) return;
    const entry = enqueueAiRequest({ kind: 'receipt', householdId, dataUrl, language: language === 'en' ? 'en' : 'es' });
    if (!entry) {
      setBlurryAdvice(tr('La cola ya tiene muchas facturas esperando. Regístrala a mano o inténtalo más tarde.', 'The queue has too many receipts waiting. Enter it by hand or try later.'));
      setStep('blurry_error');
      return;
    }
    if (lateScanRef.current) {
      lateScanRef.current.queueId = entry.id;
      lateScanRef.current.waiting = false;
    }
    askNotificationPermission();
    setStep('queued');
  };

  const handleManualInsteadOfWaiting = () => {
    if (lateScanRef.current) lateScanRef.current.waiting = false;
    lateScanRef.current = null;
    handleEnterManually();
  };

  function applyScanResult(result: ScannedReceiptResult, dataUrl: string) {
    if (result.isBlurry) {
      setBlurryAdvice(
        result.blurryAdvice ||
          tr('El texto del recibo se ve desenfocado. Mantén el teléfono firme y evita sombras.', 'The receipt looks blurry. Hold the phone steady and avoid shadows.')
      );
      setFailedImageUrl(dataUrl);
      setStep('blurry_error');
      return;
    }
    // "PALI SARCHI" on the receipt -> the household's "Palí" store
    const fold = (v: string) =>
      v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const scannedStore = fold(result.supermarket || '');
    const knownStore = scannedStore
      ? supermarkets.find((st) => {
          const name = fold(st.name);
          return name === scannedStore || scannedStore.startsWith(`${name} `) || name.startsWith(`${scannedStore} `);
        })
      : undefined;
    setSupermarket(knownStore?.name || result.supermarket || supermarkets[0]?.name || '');
    // No printed date and no electronic key: default to today and ask the user to confirm
    const source: DateSource = result.purchaseDate ? result.dateSource ?? 'printed' : 'none';
    setDateSource(source);
    setPurchaseDate(source === 'none' ? getTodayIso() : result.purchaseDate);
    setDiscounts(result.discounts || 0);
    setTaxes(result.taxes || 0);
    setTaxesIncluded(result.pricesIncludeTax ?? true);
    setReceiptGrandTotal(result.receiptTotal || 0);
    setScanWarnings(result.validation?.warnings ?? []);
    setWasRepaired(Boolean(result.validation?.repaired));
    setReceiptImageUrl(dataUrl);
    const memory = buildReceiptMemory(purchaseHistory);
    setDraftItems(
      result.items.map((it, idx) =>
        applyReceiptMemory(
          {
            id: `draft-up-${Date.now()}-${idx}`,
            rawReceiptName: it.rawReceiptName,
            normalizedName: it.normalizedName,
            canonicalName: it.canonicalName,
            category: it.category,
            quantity: it.quantity,
            unit: it.unit,
            unitPrice: it.unitPrice,
            grossPrice: it.grossPrice ?? it.totalPrice,
            discount: it.discount ?? 0,
            discountLabel: it.discountLabel,
            totalPrice: it.totalPrice,
            barcode: it.barcode,
            pricingMode: it.pricingMode,
            sizeKnown: it.sizeKnown,
            needsReview: it.needsReview,
            reviewReasons: it.reviewReasons,
            isShared: it.isShared,
          },
          memory
        )
      ).map((d) =>
        d.learnedFromHistory && d.sizeKnown
          ? {
              ...d,
              reviewReasons: d.reviewReasons?.filter((r) => !r.startsWith('La factura no indica')),
            }
          : d
      )
    );
    setStep('confirm');
  }

  const itemsSubtotal = Math.round(
    draftItems.reduce((sum, item) => sum + (Number(item.totalPrice) || 0), 0)
  );
  const itemPromos = Math.round(
    draftItems.reduce((sum, item) => sum + (Number(item.discount) || 0), 0)
  );
  const computedGrandTotal = Math.round(itemsSubtotal - discounts + (taxesIncluded ? 0 : taxes));
  const reviewCount = draftItems.filter((i) => i.needsReview).length;
  const totalDifference = Math.round(computedGrandTotal - receiptGrandTotal);
  const hasMathDiscrepancy = Math.abs(totalDifference) > 1;

  const handleUpdateDraftItem = (
    id: string,
    field: keyof EditableDraftItem,
    value: string | number | boolean
  ) => {
    setDraftItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const updated = { ...item, [field]: value };
        if (field === 'quantity' || field === 'unitPrice') {
          const q = field === 'quantity' ? Number(value) : item.quantity;
          const up = field === 'unitPrice' ? Number(value) : item.unitPrice;
          updated.grossPrice = Math.round(q * up);
          updated.totalPrice = Math.max(0, updated.grossPrice - (Number(item.discount) || 0));
        }
        if (field === 'discount') {
          updated.totalPrice = Math.max(0, item.grossPrice - (Number(value) || 0));
        }
        if (field === 'totalPrice') {
          updated.grossPrice = (Number(value) || 0) + (Number(item.discount) || 0);
        }
        if (field !== 'isShared') updated.needsReview = false;
        if (field === 'normalizedName' && typeof value === 'string') {
          const norm = normalizeReceiptProduct(value);
          updated.canonicalName = norm.canonicalName;
        }
        return updated;
      })
    );
  };

  const handleAddManualDraftItem = () => {
    setDraftItems((prev) => [
      ...prev,
      {
        id: `draft-manual-${Date.now()}`,
        rawReceiptName: 'MANUAL',
        normalizedName: '',
        canonicalName: '',
        category: defaultCategoryFor(purchaseType),
        quantity: 1,
        unit: 'unid',
        unitPrice: 0,
        grossPrice: 0,
        discount: 0,
        totalPrice: 0,
        isShared: true,
      },
    ]);
  };

  // Plan B when the AI is down: keep the photo and type the items by hand
  const handleEnterManually = () => startManual(failedImageUrl);

  const startManual = (imageUrl: string) => {
    setDigitalBundle(null);
    setPurchaseDate(getTodayIso());
    setDateSource('none');
    setDiscounts(0);
    setTaxes(0);
    setTaxesIncluded(true);
    setReceiptGrandTotal(0);
    setScanWarnings([]);
    setWasRepaired(false);
    setReceiptImageUrl(imageUrl);
    setDraftItems([]);
    setStep('confirm');
  };

  const handleCreateCustomStoreInline = () => {
    const trimmed = newStoreName.trim();
    if (!trimmed) return;
    onCreateSupermarket({
      name: trimmed,
      type: newStoreType,
      color: '#0284c7',
      locationHint: newStoreLocation.trim() || 'Comercio Local',
      isCustom: true,
    });
    setSupermarket(trimmed);
    setNewStoreName('');
    setNewStoreLocation('');
    setShowNewStoreForm(false);
  };

  const handleConfirmAndSave = () => {
    // Also register supermarket if user typed one not in list
    if (
      supermarket.trim() &&
      !supermarkets.some((s) => s.name.toLowerCase() === supermarket.trim().toLowerCase())
    ) {
      onCreateSupermarket({
        name: supermarket.trim(),
        type: 'Abastecedor / Pulpería',
        color: '#0284c7',
        isCustom: true,
      });
    }

    const purchaseId = editingPurchase?.id ?? `pur-${Date.now()}`;
    const finalItems: PurchaseItem[] = draftItems.map((d, idx) => {
      const baseConv = normalizeToBaseUnit(d.quantity, d.unit, d.normalizedName);
      return {
        id: `pi-${Date.now()}-${idx}`,
        purchaseId,
        rawReceiptName: d.rawReceiptName,
        normalizedName: d.normalizedName,
        canonicalName: d.canonicalName || normalizeReceiptProduct(d.normalizedName).canonicalName,
        category: d.category,
        quantity: Number(d.quantity),
        unit: normalizeUnit(d.unit),
        baseUnitQuantity: baseConv.baseUnitQuantity,
        baseUnit: baseConv.baseUnit,
        unitPrice: Number(d.unitPrice),
        totalPrice: Number(d.totalPrice),
        isShared: d.isShared,
        assignedTo: d.isShared ? undefined : d.assignedTo ?? paidByMemberId,
        createdBy: paidByMemberId,
        purchaseDate,
        supermarket,
      };
    });

    // Purchase keeps the classic breakdown: gross subtotal - all discounts (+ IVA only when not included)
    const grossSubtotal = itemsSubtotal + itemPromos;
    const allDiscounts = itemPromos + Number(discounts);
    const newPurchase: Purchase = {
      id: purchaseId,
      householdId: editingPurchase?.householdId ?? '',
      supermarket,
      purchaseDate,
      createdBy: paidByMemberId,
      subtotal: grossSubtotal,
      discounts: allDiscounts,
      taxes: Number(taxes),
      totalAmount: Number(receiptGrandTotal),
      notes: taxesIncluded && Number(taxes) > 0 ? 'IVA incluido en los precios' : undefined, // kept in Spanish: other screens look for it
      receiptImageUrl,
      purchaseType,
      items: finalItems,
    };

    if (editingPurchase && onUpdatePurchase) {
      onUpdatePurchase(newPurchase);
    } else {
      onSavePurchase(newPurchase, digitalBundle ?? undefined);
      if (queuedScan) {
        removeAiQueueEntry(queuedScan.id);
        onQueuedScanSaved?.(queuedScan.id);
      }
    }
    setStep('upload');
    setDigitalBundle(null);
    onClose();
  };

  const closeScanner = () => {
    setStep('upload');
    setDigitalBundle(null);
    onClose();
  };

  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const addItemAndEdit = () => {
    handleAddManualDraftItem();
    setExpandNewest(true);
  };

  const setAssignee = (id: string, value: string) =>
    setDraftItems((prev) =>
      prev.map((d) =>
        d.id !== id
          ? d
          : value === 'shared'
            ? { ...d, isShared: true, assignedTo: undefined }
            : { ...d, isShared: false, assignedTo: value }
      )
    );

  const sheetTitle = isEditing
    ? language === 'es'
      ? 'Editar compra'
      : 'Edit purchase'
    : step === 'confirm'
      ? language === 'es'
        ? 'Revisar y guardar'
        : 'Review and save'
      : language === 'es'
        ? 'Registrar compra'
        : 'Add purchase';

  const footer =
    step === 'confirm' ? (
      <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
        {!isEditing && (
          <Button variant="ghost" onClick={() => setStep('upload')}>
            <RefreshCw className="w-4 h-4" /> {tr('Escanear otra', 'Scan another')}
          </Button>
        )}
        <div className="sm:ml-auto flex items-center gap-3">
          <span className="hidden sm:block text-sm text-[var(--text-muted)]">
            {draftItems.length} {draftItems.length === 1 ? tr('producto', 'item') : tr('productos', 'items')}
          </span>
          <Button size="lg" block className="sm:w-auto" onClick={handleConfirmAndSave} disabled={draftItems.length === 0}>
            <CheckCircle2 className="w-5 h-5" />
            {isEditing ? tr('Guardar cambios', 'Save changes') : tr('Guardar compra', 'Save purchase')} · {formatCurrency(receiptGrandTotal, currency)}
          </Button>
        </div>
      </div>
    ) : undefined;

  const receiptPreview = (
    <div className="rounded-2xl bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] p-2 flex justify-center">
      {receiptImageUrl && receiptFileKind(receiptImageUrl) !== 'image' ? (
        <button
          type="button"
          onClick={() =>
            openFileViewer({ url: receiptImageUrl, name: receiptFileKind(receiptImageUrl) === 'xml' ? 'factura.xml' : 'factura.pdf' })
          }
          className="py-10 flex flex-col items-center gap-2 text-sm font-semibold text-avocado-700 dark:text-avocado-300"
        >
          <FileText className="w-10 h-10" />
          {receiptFileKind(receiptImageUrl) === 'xml' ? tr('Ver factura (XML)', 'View invoice (XML)') : tr('Ver PDF', 'View PDF')}
        </button>
      ) : receiptImageUrl ? (
        <button type="button" onClick={() => openFileViewer({ url: receiptImageUrl, name: 'factura.jpg' })} title={tr('Ver la foto completa', 'View full photo')}>
          <img src={receiptImageUrl} alt={tr('Factura escaneada', 'Scanned receipt')} className="max-w-full max-h-[60vh] object-contain rounded-xl" />
        </button>
      ) : (
        <p className="py-8 text-sm text-[var(--text-muted)]">{tr('Sin imagen de la factura', 'No receipt image')}</p>
      )}
    </div>
  );

  return (
    <Sheet onClose={closeScanner} title={sheetTitle} icon={<ScanLine className="w-5 h-5" />} size="xl" tall={step === 'confirm'} footer={footer}>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf,.pdf,.xml,text/xml,application/xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          setDigitalBundle(null);
          if (f) handleFileUpload(f);
          e.target.value = '';
        }}
      />
      <input
        ref={digitalInputRef}
        type="file"
        multiple
        accept="application/pdf,.pdf,.xml,text/xml,application/xml,image/*"
        className="hidden"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          if (list.length) void handleDigitalFiles(list);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          setDigitalBundle(null);
          if (f) handleFileUpload(f);
          e.target.value = '';
        }}
      />

      {step === 'upload' && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const list = Array.from(e.dataTransfer.files ?? []);
            if (list.length > 1) void handleDigitalFiles(list);
            else if (list[0]) {
              setDigitalBundle(null);
              handleFileUpload(list[0]);
            }
          }}
          className={`max-w-2xl mx-auto space-y-3 rounded-3xl transition ${isDragging ? 'ring-4 ring-avocado-400/40 bg-avocado-50/50 dark:bg-white/5' : ''}`}
        >
          <button
            onClick={() => cameraInputRef.current?.click()}
            disabled={!aiAvailable}
            className="w-full rounded-3xl bg-avocado-600 hover:bg-avocado-700 text-white p-6 sm:p-8 flex flex-col items-center gap-3 text-center transition disabled:opacity-50"
          >
            <span className="w-16 h-16 rounded-2xl bg-white/15 flex items-center justify-center">
              <Camera className="w-8 h-8" />
            </span>
            <span className="text-lg font-bold">{tr('Tomar foto de la factura', 'Take a photo of the receipt')}</span>
            <span className="text-sm text-avocado-100 max-w-sm">
              {tr('La IA lee productos, descuentos y el total. Tú solo revisas.', 'The AI reads items, discounts and the total. You just check.')}
            </span>
          </button>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <button
              onClick={() => digitalInputRef.current?.click()}
              className="card p-4 flex items-center gap-3 text-left hover:border-avocado-400 transition min-h-[72px]"
            >
              <FileStack className="w-6 h-6 text-avocado-600 dark:text-avocado-400 shrink-0" />
              <span>
                <span className="block font-semibold">{tr('Importar factura digital', 'Import digital invoice')}</span>
                <span className="block text-xs text-[var(--text-muted)]">
                  {tr('XML, PDF y respuesta de Hacienda juntos, o solo uno', 'XML, PDF and Hacienda response together, or just one')}
                </span>
              </span>
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="card p-4 flex items-center gap-3 text-left hover:border-avocado-400 transition min-h-[72px]"
            >
              <Upload className="w-6 h-6 text-avocado-600 dark:text-avocado-400 shrink-0" />
              <span>
                <span className="block font-semibold">{tr('Subir archivo', 'Upload a file')}</span>
                <span className="block text-xs text-[var(--text-muted)]">{tr('Foto, PDF o XML de factura electrónica', 'Photo, PDF or e-invoice XML')}</span>
              </span>
            </button>
            <button
              onClick={handleEnterManually}
              className="card p-4 flex items-center gap-3 text-left hover:border-avocado-400 transition min-h-[72px]"
            >
              <PencilLine className="w-6 h-6 text-avocado-600 dark:text-avocado-400 shrink-0" />
              <span>
                <span className="block font-semibold">{tr('Registrar a mano', 'Enter by hand')}</span>
                <span className="block text-xs text-[var(--text-muted)]">{tr('Sin foto, producto por producto', 'No photo, item by item')}</span>
              </span>
            </button>
          </div>
          <p className="hidden sm:block text-center text-xs text-[var(--text-muted)] pt-1">{tr('También puedes arrastrar el archivo aquí.', 'You can also drop the file here.')}</p>
          {aiQuota && !aiQuota.exempt && (
            <p className={`text-center text-xs ${aiAvailable ? 'text-[var(--text-muted)]' : 'text-amber-700 dark:text-amber-300 font-semibold'}`}>
              {describeAiQuota(aiQuota)}
              {!aiAvailable && ` ${tr('Puedes registrar la factura a mano.', 'You can enter the receipt by hand.')}`}
            </p>
          )}
        </div>
      )}

      {step === 'scanning' && (
        <div className="py-10 flex flex-col items-center gap-6 max-w-xl mx-auto">
          <span className="w-14 h-14 rounded-2xl bg-avocado-600 text-white flex items-center justify-center">
            <Sparkles className="w-7 h-7 animate-spin" />
          </span>
          <div className="text-center space-y-1" aria-live="polite">
            <h3 className="text-lg font-bold">{scanStageText}</h3>
            <p className="text-sm text-[var(--text-muted)]">Esto puede tardar unos segundos.</p>
          </div>
          <div className="w-full space-y-3">
            <div className="h-12 rounded-xl liquid-skeleton" />
            <div className="h-16 rounded-xl liquid-skeleton" />
            <div className="h-16 rounded-xl liquid-skeleton" />
          </div>
        </div>
      )}

      {step === 'ai_unavailable' && (
        <div className="max-w-md mx-auto text-center space-y-4 py-4">
          <span className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
            <Clock className="w-7 h-7" />
          </span>
          <h3 className="text-lg font-bold">
            {aiUnavailableReason === 'slow' ? tr('La IA está tardando mucho', 'The AI is taking too long') : tr('La IA no está disponible ahora', 'The AI is not available right now')}
          </h3>
          <p className="text-sm text-[var(--text-secondary)]">
            {aiUnavailableReason === 'slow'
              ? tr('Puedes dejarla en cola y te avisamos cuando esté lista, o registrarla a mano.', 'Queue it and we will tell you when it is ready, or enter it by hand.')
              : blurryAdvice || tr('Puedes dejarla en cola o registrarla a mano.', 'Queue it or enter it by hand.')}
          </p>
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={handleQueueReceipt}>
              <Clock className="w-4 h-4" /> {tr('Dejar en cola', 'Queue it')}
            </Button>
            <Button size="lg" variant="secondary" onClick={handleManualInsteadOfWaiting}>
              <PencilLine className="w-4 h-4" /> Registrar a mano
            </Button>
          </div>
          {aiUnavailableReason === 'slow' && (
            <p className="text-xs text-[var(--text-muted)]">{tr('Si la IA responde mientras decides, se abre sola.', 'If the AI answers meanwhile, it opens on its own.')}</p>
          )}
        </div>
      )}

      {step === 'queued' && (
        <div className="max-w-md mx-auto text-center space-y-4 py-4">
          <CheckCircle2 className="w-14 h-14 mx-auto text-avocado-600" />
          <h3 className="text-lg font-bold">{tr('Factura en cola', 'Receipt queued')}</h3>
          <p className="text-sm text-[var(--text-secondary)]">
            {tr('La leeremos cuando la IA esté disponible y te avisaremos para revisarla.', 'We will read it when the AI is available and let you know to review it.')}
          </p>
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={closeScanner}>
              Listo
            </Button>
            <Button size="lg" variant="secondary" onClick={() => setStep('upload')}>
              {tr('Escanear otra', 'Scan another')}
            </Button>
          </div>
        </div>
      )}

      {step === 'blurry_error' && (
        <div className="max-w-md mx-auto space-y-4 py-2">
          <div className="text-center space-y-2">
            <span className="w-14 h-14 rounded-2xl bg-coral-500/15 text-coral-500 flex items-center justify-center mx-auto">
              <FileWarning className="w-7 h-7" />
            </span>
            <h3 className="text-lg font-bold">{tr('No pudimos leer bien la factura', 'We could not read the receipt well')}</h3>
            <p className="text-sm text-[var(--text-secondary)]">{blurryAdvice}</p>
          </div>
          <ul className="rounded-2xl bg-[var(--glass-bg-subtle)] p-4 text-sm space-y-1.5 text-[var(--text-secondary)] list-disc list-inside">
            <li>{tr('Alisa el papel sobre una mesa.', 'Flatten the paper on a table.')}</li>
            <li>{tr('Usa buena luz, sin sombras sobre los precios.', 'Use good light, no shadows over the prices.')}</li>
            <li>{tr('Que se vean los nombres y los montos completos.', 'Make sure names and amounts are fully visible.')}</li>
          </ul>
          <div className="flex flex-col gap-2">
            <Button size="lg" onClick={() => setStep('upload')}>
              <RefreshCw className="w-4 h-4" /> {tr('Intentar con otra foto', 'Try another photo')}
            </Button>
            {failedImageUrl && (
              <Button size="lg" variant="secondary" onClick={handleEnterManually}>
                <PencilLine className="w-4 h-4" /> {tr('Registrar a mano con esta foto', 'Enter by hand with this photo')}
              </Button>
            )}
            {getSupabaseClient() && (
              <Button
                variant="ghost"
                onClick={() => openReportProblem({ prefill: `Error al escanear una factura: "${blurryAdvice}"\n\n` })}
              >
                <FileWarning className="w-4 h-4" /> Reportar este problema
              </Button>
            )}
          </div>
        </div>
      )}

      {step === 'confirm' && (
        <div className="lg:grid lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-8 lg:items-start">
          {/* Receipt photo: sticky column on desktop, collapsible on phones */}
          <aside className="hidden lg:block lg:sticky lg:top-0 space-y-3">{receiptPreview}</aside>

          <div className="space-y-6 min-w-0">
            {/* Sum check */}
            {hasMathDiscrepancy ? (
              <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
                <p className="text-sm flex gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    <strong className="block">
                      {tr('La suma no cuadra por', 'The sum is off by')} {formatCurrency(Math.abs(totalDifference), currency)}
                    </strong>
                    <span className="text-[var(--text-secondary)]">
                      {tr('Productos', 'Items')} {formatCurrency(computedGrandTotal, currency)} {tr('vs. total de la factura', 'vs. receipt total')}{' '}
                      {formatCurrency(receiptGrandTotal, currency)}. {tr('Revisa los productos o ajusta el total.', 'Check the items or adjust the total.')}
                    </span>
                  </span>
                </p>
                <Button variant="secondary" size="sm" onClick={() => setReceiptGrandTotal(computedGrandTotal)}>
                  Usar {formatCurrency(computedGrandTotal, currency)} como total
                </Button>
              </div>
            ) : draftItems.length > 0 ? (
              <p className="rounded-2xl bg-avocado-50 dark:bg-avocado-500/10 px-4 py-3 text-sm flex items-center gap-2.5 text-avocado-800 dark:text-avocado-200">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                {tr('La suma de los productos coincide con el total', 'The items add up to the total')}
                {itemPromos > 0 && <> (incluye {formatCurrency(itemPromos, currency)} en promociones)</>}.
              </p>
            ) : null}

            {(scanWarnings.length > 0 || reviewCount > 0 || wasRepaired) && (
              <div className="space-y-1.5 text-sm">
                {wasRepaired && (
                  <p className="flex items-start gap-2 text-[var(--text-secondary)]">
                    <RefreshCw className="w-4 h-4 shrink-0 mt-0.5 text-avocado-600" />
                    La primera lectura no cuadraba; se hizo una segunda lectura automática.
                  </p>
                )}
                {scanWarnings
                  .filter((w) => !w.startsWith('La suma'))
                  .map((w) => (
                    <p key={w} className="flex items-start gap-2 text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {w}
                    </p>
                  ))}
                {reviewCount > 0 && (
                  <p className="flex items-start gap-2 text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    {reviewCount === 1 ? tr('1 producto para revisar (marcado abajo).', '1 item to check (marked below).') : tr(`${reviewCount} productos para revisar (marcados abajo).`, `${reviewCount} items to check (marked below).`)}
                  </p>
                )}
              </div>
            )}

            {receiptImageUrl && (
              <details className="lg:hidden group rounded-2xl border border-[var(--glass-border)]">
                <summary className="list-none cursor-pointer min-h-12 px-4 flex items-center justify-between text-sm font-semibold">
                  <span className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-avocado-600" /> {tr('Ver la factura original', 'View the original receipt')}
                  </span>
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)] transition group-open:rotate-180" />
                </summary>
                <div className="px-2 pb-2">{receiptPreview}</div>
              </details>
            )}

            {/* Purchase details */}
            <FormSection title={tr('Datos de la compra', 'Purchase details')}>
              <div className="grid sm:grid-cols-2 gap-4">
                <Field
                  label={tr('Comercio', 'Store')}
                  className="sm:col-span-2"
                  action={
                    <button
                      type="button"
                      onClick={() => setShowNewStoreForm((s) => !s)}
                      className="text-sm font-semibold text-avocado-700 dark:text-avocado-300 min-h-8 flex items-center gap-1"
                    >
                      {showNewStoreForm ? tr('Cancelar', 'Cancel') : <><Plus className="w-4 h-4" /> {tr('Nuevo', 'New')}</>}
                    </button>
                  }
                >
                  {(id) => (
                    <SelectInput id={id} value={supermarket} onChange={(e) => setSupermarket(e.target.value)}>
                      {supermarkets.map((st) => (
                        <option key={st.id} value={st.name}>
                          {st.name}
                        </option>
                      ))}
                      {!supermarkets.some((s) => s.name === supermarket) && <option value={supermarket}>{supermarket}</option>}
                    </SelectInput>
                  )}
                </Field>

                {showNewStoreForm && (
                  <div className="sm:col-span-2 rounded-2xl bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] p-4 space-y-3 animate-spring-in">
                    <p className="text-sm font-bold flex items-center gap-2">
                      <Store className="w-4 h-4 text-avocado-600" /> {tr('Nuevo comercio', 'New store')}
                    </p>
                    <Field label={tr('Nombre', 'Name')}>
                      {(id) => (
                        <TextInput
                          id={id}
                          value={newStoreName}
                          onChange={(e) => setNewStoreName(e.target.value)}
                          placeholder={tr('Ej. Pulpería La Amistad', 'E.g. Corner store')}
                          autoComplete="off"
                          enterKeyHint="next"
                        />
                      )}
                    </Field>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <Field label={tr('Tipo', 'Type')}>
                        {(id) => (
                          <SelectInput id={id} value={newStoreType} onChange={(e) => setNewStoreType(e.target.value as SupermarketType)}>
                            {SUPERMARKET_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {translateStoreType(t)}
                              </option>
                            ))}
                          </SelectInput>
                        )}
                      </Field>
                      <Field label={tr('Zona (opcional)', 'Area (optional)')}>
                        {(id) => (
                          <TextInput id={id} value={newStoreLocation} onChange={(e) => setNewStoreLocation(e.target.value)} placeholder={tr('Ej. San Pedro', 'E.g. Downtown')} />
                        )}
                      </Field>
                    </div>
                    <Button variant="soft" onClick={handleCreateCustomStoreInline} disabled={!newStoreName.trim()}>
                      {tr('Agregar y usar este comercio', 'Add and use this store')}
                    </Button>
                  </div>
                )}

                <Field label={tr('Tipo de compra', 'Purchase type')} hint={purchaseTypeChoice ? undefined : tr('Según el comercio y los productos.', 'Based on the store and items.')}>
                  {(id) => (
                    <SelectInput id={id} value={purchaseType} onChange={(e) => setPurchaseTypeChoice(e.target.value as PurchaseType)}>
                      {PURCHASE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {tr(t.label, t.labelEn)}
                        </option>
                      ))}
                    </SelectInput>
                  )}
                </Field>

                <Field
                  label={tr('Fecha', 'Date')}
                  error={dateSource === 'none' ? tr('La factura no trae fecha: confírmala.', 'The receipt has no date: confirm it.') : undefined}
                  hint={dateSource === 'clave' ? tr('Tomada de la clave de la factura electrónica.', 'Taken from the e-invoice key.') : undefined}
                >
                  {(id) => (
                    <DateInput
                      id={id}
                      lang={language}
                      value={purchaseDate}
                      max={getTodayIso()}
                      onChange={(iso) => {
                        setPurchaseDate(iso);
                        setDateSource('printed');
                      }}
                      className={dateSource === 'none' ? '!border-amber-500 ring-4 ring-amber-500/15' : ''}
                    />
                  )}
                </Field>
                <Field label={tr('Pagó', 'Paid by')}>
                  {(id) =>
                    members.length <= 3 ? (
                      <Segmented
                        aria-label={tr('Quién pagó', 'Who paid')}
                        value={paidByMemberId}
                        onChange={setPaidByMemberId}
                        options={members.map((m) => ({ value: m.id, label: m.name.split(' ')[0] }))}
                      />
                    ) : (
                      <SelectInput id={id} value={paidByMemberId} onChange={(e) => setPaidByMemberId(e.target.value)}>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </SelectInput>
                    )
                  }
                </Field>
              </div>
            </FormSection>

            {/* Items */}
            <FormSection
              title={`${tr('Productos', 'Items')} (${draftItems.length})`}
              description={tr('Toca un producto para corregir nombre, cantidad o precio.', 'Tap an item to fix its name, quantity or price.')}
            >
              {draftItems.length === 0 && (
                <p className="rounded-2xl border-2 border-dashed border-[var(--glass-border-strong)] p-5 text-center text-sm text-[var(--text-muted)]">
                  {tr('Aún no hay productos. Agrega el primero.', 'No items yet. Add the first one.')}
                </p>
              )}
              <ul className="space-y-2">
                {draftItems.map((item) => {
                  const open = expandedIds.has(item.id) || Boolean(item.needsReview);
                  const assigneeName = item.isShared
                    ? null
                    : members.find((m) => m.id === (item.assignedTo ?? paidByMemberId))?.name.split(' ')[0];
                  return (
                    <li
                      key={item.id}
                      className={`rounded-2xl border bg-[var(--bg-primary)] ${
                        item.needsReview ? 'border-amber-500/60' : open ? 'border-avocado-300 dark:border-avocado-700' : 'border-[var(--glass-border)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpanded(item.id)}
                        aria-expanded={open}
                        className="w-full flex items-center gap-3 px-4 py-3 text-left min-h-14"
                      >
                        <span className="flex-1 min-w-0">
                          <span className="block text-[15px] font-semibold truncate">
                            {item.normalizedName || <span className="text-[var(--text-muted)] font-normal">{tr('Producto sin nombre', 'Unnamed item')}</span>}
                          </span>
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                            <span>
                              {item.quantity} {item.unit}
                            </span>
                            {item.discount > 0 && <span className="text-avocado-700 dark:text-avocado-300">{tr('promo', 'deal')} −{formatCurrency(item.discount, currency)}</span>}
                            {assigneeName && <span>· de {assigneeName}</span>}
                            {item.learnedFromHistory && <span>· reconocido</span>}
                            {item.needsReview && (
                              <span className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" /> {tr('Revisar', 'Check')}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="text-[15px] font-semibold tabular-nums">{formatCurrency(item.totalPrice, currency)}</span>
                        <ChevronDown className={`w-4 h-4 text-[var(--text-muted)] transition ${open ? 'rotate-180' : ''}`} />
                      </button>

                      {open && (
                        <div className="px-4 pb-4 pt-1 space-y-4 border-t border-[var(--glass-border)]">
                          {item.rawReceiptName && item.rawReceiptName !== 'MANUAL' && (
                            <p className="pt-3 text-xs text-[var(--text-muted)]">
                              {tr('En la factura:', 'On the receipt:')} <span className="font-mono">{item.rawReceiptName}</span>
                              {item.barcode && <span className="opacity-70"> · {item.barcode}</span>}
                            </p>
                          )}
                          {(item.reviewReasons?.length ?? 0) > 0 && (
                            <p className="text-sm text-amber-700 dark:text-amber-300">{item.reviewReasons?.join(' ')}</p>
                          )}
                          <div className="grid sm:grid-cols-2 gap-4 pt-1">
                            <Field label={tr('Producto', 'Item')} className="sm:col-span-2">
                              {(id) => (
                                <TextInput
                                  id={id}
                                  value={item.normalizedName}
                                  onChange={(e) => handleUpdateDraftItem(item.id, 'normalizedName', e.target.value)}
                                  placeholder={tr('Ej. Leche Dos Pinos 1L', 'E.g. Whole milk 1L')}
                                  autoComplete="off"
                                  enterKeyHint="next"
                                />
                              )}
                            </Field>
                            <Field label={tr('Cantidad', 'Quantity')}>
                              {() => (
                                <Stepper
                                  label={tr('cantidad', 'quantity')}
                                  value={item.quantity}
                                  min={0}
                                  step={item.pricingMode === 'weight' ? 0.1 : 1}
                                  onChange={(v) => handleUpdateDraftItem(item.id, 'quantity', v)}
                                />
                              )}
                            </Field>
                            <Field label={tr('Unidad', 'Unit')}>
                              {(id) => (
                                <UnitSelect
                                  id={id}
                                  value={item.unit}
                                  onValueChange={(u) => handleUpdateDraftItem(item.id, 'unit', u)}
                                />
                              )}
                            </Field>
                            <Field label={tr('Precio por unidad', 'Unit price')}>
                              {(id) => (
                                <MoneyInput
                                  id={id}
                                  currency={currency}
                                  value={item.unitPrice}
                                  onValueChange={(v) => handleUpdateDraftItem(item.id, 'unitPrice', v)}
                                />
                              )}
                            </Field>
                            <Field label={tr('Total pagado', 'Total paid')} hint={item.discount > 0 ? `${tr('Ya con la promoción. Antes', 'With the deal. Before')} ${formatCurrency(item.grossPrice, currency)}.` : undefined}>
                              {(id) => (
                                <MoneyInput
                                  id={id}
                                  currency={currency}
                                  value={item.totalPrice}
                                  onValueChange={(v) => handleUpdateDraftItem(item.id, 'totalPrice', v)}
                                  className="font-semibold"
                                />
                              )}
                            </Field>
                            {item.discount > 0 && (
                              <Field label={item.discountLabel || tr('Promoción', 'Deal')}>
                                {(id) => (
                                  <MoneyInput
                                    id={id}
                                    currency={currency} prefix="−"
                                    value={item.discount}
                                    onValueChange={(v) => handleUpdateDraftItem(item.id, 'discount', v)}
                                    className="pl-10"
                                  />
                                )}
                              </Field>
                            )}
                            <Field label={tr('Categoría', 'Category')}>
                              {(id) => (
                                <SelectInput
                                  id={id}
                                  value={item.category}
                                  onChange={(e) => handleUpdateDraftItem(item.id, 'category', e.target.value as GroceryCategory)}
                                >
                                  {categories.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {translateCategory(cat, language)}
                                    </option>
                                  ))}
                                </SelectInput>
                              )}
                            </Field>
                            <Field label={tr('¿De quién es?', 'Whose is it?')}>
                              {(id) => (
                                <SelectInput
                                  id={id}
                                  value={item.isShared ? 'shared' : item.assignedTo ?? paidByMemberId}
                                  onChange={(e) => setAssignee(item.id, e.target.value)}
                                >
                                  <option value="shared">{tr('De todo el hogar', 'Whole household')}</option>
                                  {members.map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {tr('Solo de', 'Only')} {m.name.split(' ')[0]}
                                    </option>
                                  ))}
                                </SelectInput>
                              )}
                            </Field>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => setDraftItems((prev) => prev.filter((i) => i.id !== item.id))}
                            >
                              <Trash2 className="w-4 h-4" /> Quitar
                            </Button>
                            <Button variant="soft" size="sm" onClick={() => toggleExpanded(item.id)}>
                              <Check className="w-4 h-4" /> {tr('Listo', 'Done')}
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Button variant="secondary" block onClick={addItemAndEdit}>
                <Plus className="w-4 h-4" /> {tr('Agregar producto', 'Add item')}
              </Button>
            </FormSection>

            {/* Totals */}
            <FormSection title={tr('Totales', 'Totals')}>
              <div className="rounded-2xl border border-[var(--glass-border)] divide-y divide-[var(--glass-border)]">
                <div className="flex items-center justify-between px-4 min-h-12 text-sm">
                  <span className="text-[var(--text-secondary)]">{tr('Productos (con promociones)', 'Items (with deals)')}</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(itemsSubtotal, currency)}</span>
                </div>
                <div className="px-4 py-3 grid grid-cols-[1fr_minmax(0,9.5rem)] items-center gap-3">
                  <label htmlFor="scanner-discounts" className="text-sm text-[var(--text-secondary)]">
                    {tr('Otros descuentos', 'Other discounts')}
                  </label>
                  <MoneyInput id="scanner-discounts" currency={currency} prefix="−" value={discounts} onValueChange={setDiscounts} className="pl-10 text-right" />
                </div>
                <div className="px-4 py-3 grid grid-cols-[1fr_minmax(0,9.5rem)] items-center gap-3">
                  <span className="text-sm text-[var(--text-secondary)] flex items-center gap-3">
                    <Switch checked={taxesIncluded} onChange={setTaxesIncluded} label={tr('IVA incluido en los precios', 'VAT included in prices')} />
                    <span>{taxesIncluded ? tr('IVA incluido', 'VAT included') : tr('IVA aparte', 'VAT extra')}</span>
                  </span>
                  <MoneyInput id="scanner-taxes" currency={currency} value={taxes} onValueChange={setTaxes} className="text-right" aria-label={tr('Monto de IVA', 'VAT amount')} />
                </div>
                <div className="px-4 py-3 grid grid-cols-[1fr_minmax(0,9.5rem)] items-center gap-3">
                  <label htmlFor="scanner-total" className="text-[15px] font-bold">
                    {tr('Total de la factura', 'Receipt total')}
                  </label>
                  <MoneyInput
                    id="scanner-total"
                    currency={currency}
                    value={receiptGrandTotal}
                    onValueChange={setReceiptGrandTotal}
                    className={`text-right font-bold ${hasMathDiscrepancy ? 'border-amber-500' : ''}`}
                  />
                </div>
              </div>
            </FormSection>
          </div>
        </div>
      )}
    </Sheet>
  );
};
