// ============================================================================
// "Facturas por correo": the household mailbox and the invoices it received.
// ============================================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { tr } from '../lib/i18n';
import { inferPurchaseType, type Purchase, type PurchaseItem, type SupermarketStore } from '../types/grocery';
import type { ScannedReceiptResult } from './geminiAndSupabaseService';
import { parseElectronicInvoiceXml } from '../lib/electronicInvoice';
import { normalizeReceiptProduct } from '../lib/restockEngine';
import { normalizeUnit } from '../lib/units';

const BUCKET = 'inbound-invoices';
export const INBOUND_DOMAIN = ((import.meta.env.VITE_INBOUND_DOMAIN as string | undefined) ?? '').trim();

export interface InvoiceMailbox {
  householdId: string;
  code: string;
  /** Readable name (alias@domain); null until the household picks one */
  alias: string | null;
  isActive: boolean;
  autoImport: boolean;
}

/** Files an e-invoice email should carry; `missing` lists the ones that didn't arrive */
export type InboundPart = 'factura' | 'respuesta' | 'pdf';

export type InboundStatus = 'pending' | 'imported' | 'rejected' | 'duplicate' | 'error' | 'confirmation';

export interface InboundInvoice {
  id: string;
  sender: string;
  subject: string;
  clave: string | null;
  issuer: string | null;
  total: number | null;
  issuedAt: string | null;
  status: InboundStatus;
  errorDetail: string | null;
  confirmationCode: string | null;
  xmlPath: string | null;
  responsePath: string | null;
  pdfPath: string | null;
  /** Original attachment names, to download them as they arrived */
  fileNames: Partial<Record<InboundPart, string>>;
  /** What Hacienda answered ("aceptado", "rechazado"…), from its response XML */
  haciendaStatus: string | null;
  /** Invoice XML + Hacienda response + PDF all arrived */
  isComplete: boolean;
  missing: InboundPart[];
  receivedAt: string;
}

const partLabel = (part: InboundPart): string =>
  ({
    factura: tr('el XML de la factura', 'the invoice XML'),
    respuesta: tr('la respuesta de Hacienda', "Hacienda's response"),
    pdf: tr('el PDF', 'the PDF'),
  })[part];

/** "Falta el PDF y la respuesta de Hacienda" */
export function missingText(missing: InboundPart[]): string {
  const parts = missing.map(partLabel);
  if (parts.length === 0) return '';
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} ${tr('y', 'and')} ${parts[parts.length - 1]}`;
  return tr(`Falta ${list}`, `Missing ${list}`);
}

export const isHaciendaRejected = (inv: InboundInvoice) => Boolean(inv.haciendaStatus && /rechaz/.test(inv.haciendaStatus));

/** Only complete sets that Hacienda accepted are imported without review */
export const canAutoImport = (inv: InboundInvoice) =>
  inv.status === 'pending' && inv.isComplete && Boolean(inv.xmlPath) && !isHaciendaRejected(inv);

export function aliasAddress(alias: string): string {
  return `${alias}@${INBOUND_DOMAIN}`;
}

/** Same rules as public.normalize_invoice_alias(): "Familia Peña" -> "familia-pena" */
export function normalizeAlias(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_.]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
}

export type AliasCheck = 'ok' | 'invalid' | 'reserved' | 'taken' | 'mine';

export async function checkAlias(sb: SupabaseClient, alias: string, householdId: string): Promise<AliasCheck> {
  const { data, error } = await sb.rpc('check_invoice_alias', { p_alias: alias, p_household_id: householdId });
  if (error) throw new Error(error.message);
  return data as AliasCheck;
}

/** Saves the alias (the previous one keeps working 30 days); returns the stored form */
export async function saveAlias(sb: SupabaseClient, householdId: string, alias: string): Promise<string> {
  const { data, error } = await sb.rpc('set_invoice_alias', { p_household_id: householdId, p_alias: alias });
  if (error) {
    const reason = error.message.match(/alias_(invalid|reserved|taken)/)?.[1];
    throw new Error(reason ?? error.message);
  }
  return data as string;
}

/** First free name built from the household's name: "rodriguez", "rodriguez-2"… */
export async function suggestAlias(sb: SupabaseClient, householdId: string, householdName: string): Promise<string | null> {
  const base = normalizeAlias(householdName.replace(/^(hogar|casa|familia)\s+(de\s+(la\s+|los\s+)?)?/i, '')) || 'mi-hogar';
  const root = base.length >= 3 ? base.slice(0, 27).replace(/-+$/, '') : `${base}-casa`;
  for (const candidate of [root, ...[2, 3, 4, 5, 6].map((n) => `${root}-${n}`)]) {
    try {
      const result = await checkAlias(sb, candidate, householdId);
      if (result === 'ok' || result === 'mine') return candidate;
    } catch {
      return null;
    }
  }
  return null;
}

function randomCode(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

function mapMailbox(r: Record<string, unknown>, alias: string | null): InvoiceMailbox {
  return {
    householdId: r.household_id as string,
    code: r.code as string,
    alias,
    isActive: Boolean(r.is_active),
    autoImport: Boolean(r.auto_import),
  };
}

async function currentAlias(sb: SupabaseClient, householdId: string): Promise<string | null> {
  const { data, error } = await sb
    .from('invoice_mailbox_aliases')
    .select('alias')
    .eq('household_id', householdId)
    .is('expires_at', null)
    .maybeSingle();
  return error || !data ? null : (data.alias as string);
}

/** Null when the household never turned it on (or the migration isn't applied yet). */
export async function getMailbox(sb: SupabaseClient, householdId: string): Promise<InvoiceMailbox | null> {
  const { data, error } = await sb.from('invoice_mailboxes').select('*').eq('household_id', householdId).maybeSingle();
  if (error || !data) return null;
  return mapMailbox(data, await currentAlias(sb, householdId));
}

export async function enableMailbox(sb: SupabaseClient, householdId: string, userId: string): Promise<InvoiceMailbox> {
  const existing = await getMailbox(sb, householdId);
  if (existing) {
    await updateMailbox(sb, householdId, { is_active: true });
    return { ...existing, isActive: true };
  }
  const { data, error } = await sb
    .from('invoice_mailboxes')
    .insert({ household_id: householdId, code: randomCode(), created_by: userId, auto_import: true })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return mapMailbox(data, null);
}

export async function updateMailbox(
  sb: SupabaseClient,
  householdId: string,
  patch: { is_active?: boolean; auto_import?: boolean; code?: string }
): Promise<void> {
  const { error } = await sb
    .from('invoice_mailboxes')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('household_id', householdId);
  if (error) throw new Error(error.message);
}

/** New address; the old one stops working right away (Gmail's filter must be updated). */
export async function regenerateMailboxCode(sb: SupabaseClient, householdId: string): Promise<string> {
  const code = randomCode();
  await updateMailbox(sb, householdId, { code });
  return code;
}

function mapInbound(r: Record<string, unknown>): InboundInvoice {
  return {
    id: r.id as string,
    sender: (r.sender as string) ?? '',
    subject: (r.subject as string) ?? '',
    clave: (r.clave as string | null) ?? null,
    issuer: (r.issuer as string | null) ?? null,
    total: r.total == null ? null : Number(r.total),
    issuedAt: (r.issued_at as string | null) ?? null,
    status: r.status as InboundStatus,
    errorDetail: (r.error_detail as string | null) ?? null,
    confirmationCode: (r.confirmation_code as string | null) ?? null,
    xmlPath: (r.xml_path as string | null) ?? null,
    responsePath: (r.response_path as string | null) ?? null,
    pdfPath: (r.pdf_path as string | null) ?? null,
    fileNames: r.file_names && typeof r.file_names === 'object' ? (r.file_names as Partial<Record<InboundPart, string>>) : {},
    haciendaStatus: (r.hacienda_status as string | null) ?? null,
    isComplete: Boolean(r.is_complete),
    missing: Array.isArray(r.missing) ? (r.missing as InboundPart[]) : [],
    receivedAt: r.received_at as string,
  };
}

/** Pending invoices plus recent confirmations / errors (never throws). */
export async function listInboundInvoices(sb: SupabaseClient, householdId: string): Promise<InboundInvoice[]> {
  const recent = Date.now() - 14 * 86_400_000;
  const { data, error } = await sb
    .from('inbound_invoices')
    .select('*')
    .eq('household_id', householdId)
    .in('status', ['pending', 'confirmation', 'error'])
    .gte('received_at', new Date(Date.now() - 180 * 86_400_000).toISOString())
    .order('received_at', { ascending: false })
    .limit(60);
  if (error) return [];
  return (data ?? [])
    .map(mapInbound)
    .filter((i) => i.status === 'pending' || new Date(i.receivedAt).getTime() >= recent);
}

export async function setInboundStatus(
  sb: SupabaseClient,
  id: string,
  status: Extract<InboundStatus, 'imported' | 'rejected'>,
  purchaseId?: string
): Promise<void> {
  const { error } = await sb
    .from('inbound_invoices')
    .update({ status, purchase_id: purchaseId ?? null, processed_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message);
}

/**
 * Takes a pending invoice for automatic import. Only one device wins (the update only
 * matches while it is still pending), so two members online at once don't import it twice.
 */
export async function claimInboundForImport(sb: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await sb
    .from('inbound_invoices')
    .update({ status: 'imported', processed_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id');
  return !error && (data?.length ?? 0) > 0;
}

export interface InboundFile {
  part: InboundPart;
  label: string;
  path: string;
  name: string;
}

const fileLabel = (part: InboundPart): string =>
  ({ factura: tr('Factura (XML)', 'Invoice (XML)'), respuesta: tr('Respuesta de Hacienda (XML)', 'Hacienda response (XML)'), pdf: 'PDF' })[part];

/** The original files stored for an email invoice, in a fixed order. */
export function inboundFiles(invoice: InboundInvoice): InboundFile[] {
  const base = invoice.clave ?? invoice.id;
  const entries: [InboundPart, string | null, string][] = [
    ['factura', invoice.xmlPath, `${base}.xml`],
    ['respuesta', invoice.responsePath, `${base}_respuesta.xml`],
    ['pdf', invoice.pdfPath, `${base}.pdf`],
  ];
  return entries
    .filter(([, path]) => !!path)
    .map(([part, path, fallback]) => ({ part, label: fileLabel(part), path: path!, name: invoice.fileNames[part] || fallback }));
}

/** Signed link to a stored file; with `downloadName` the browser saves it under that name. */
export async function inboundFileUrl(sb: SupabaseClient, path: string, downloadName?: string): Promise<string | null> {
  const { data } = await sb.storage.from(BUCKET).createSignedUrl(path, 600, downloadName ? { download: downloadName } : undefined);
  return data?.signedUrl ?? null;
}

/** Email invoice a purchase was imported from, if any */
export async function inboundInvoiceForPurchase(sb: SupabaseClient, inboundInvoiceId: string): Promise<InboundInvoice | null> {
  const { data, error } = await sb.from('inbound_invoices').select('*').eq('id', inboundInvoiceId).maybeSingle();
  return error || !data ? null : mapInbound(data as Record<string, unknown>);
}

/** Downloads and reads the XML in the browser with the same parser as manual uploads. */
export async function loadInboundScan(
  sb: SupabaseClient,
  invoice: InboundInvoice
): Promise<{ dataUrl: string; result: ScannedReceiptResult } | null> {
  if (!invoice.xmlPath) return null;
  const { data, error } = await sb.storage.from(BUCKET).download(invoice.xmlPath);
  if (error || !data) return null;
  const xml = await data.text();
  const result = parseElectronicInvoiceXml(xml);
  if (!result) return null;
  const bytes = new TextEncoder().encode(xml);
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return { dataUrl: `data:application/xml;base64,${btoa(binary)}`, result };
}

const fold = (v: string) => v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/** Same conversion the scanner does on "Guardar", for invoices imported automatically. */
export function purchaseFromScan(
  result: ScannedReceiptResult,
  dataUrl: string,
  supermarkets: SupermarketStore[],
  memberId: string,
  inboundInvoiceId?: string
): Purchase {
  const scannedStore = fold(result.supermarket || '');
  const known = scannedStore
    ? supermarkets.find((st) => {
        const name = fold(st.name);
        return name === scannedStore || scannedStore.startsWith(`${name} `) || name.startsWith(`${scannedStore} `);
      })
    : undefined;
  const supermarket = known?.name || result.supermarket || 'Factura electrónica';
  const purchaseDate = result.purchaseDate || new Date().toISOString().slice(0, 10);
  const items: PurchaseItem[] = result.items.map((it, idx) => ({
    id: `pi-${Date.now()}-${idx}`,
    purchaseId: '',
    rawReceiptName: it.rawReceiptName,
    normalizedName: it.normalizedName,
    canonicalName: it.canonicalName || normalizeReceiptProduct(it.normalizedName).canonicalName,
    category: it.category,
    quantity: it.quantity,
    unit: normalizeUnit(it.unit),
    baseUnitQuantity: it.baseUnitQuantity,
    baseUnit: it.baseUnit,
    unitPrice: it.unitPrice,
    totalPrice: it.totalPrice,
    isShared: true,
    createdBy: memberId,
    purchaseDate,
    supermarket,
  }));
  const itemsTotal = items.reduce((s, i) => s + i.totalPrice, 0);
  const promos = result.items.reduce((s, i) => s + (i.discount || 0), 0);
  return {
    id: '',
    householdId: '',
    supermarket,
    purchaseDate,
    createdBy: memberId,
    subtotal: itemsTotal + promos,
    discounts: promos + (result.discounts || 0),
    taxes: result.taxes || 0,
    totalAmount: result.receiptTotal || itemsTotal,
    notes: 'Importada por correo',
    purchaseType: inferPurchaseType(known?.type, items.map((i) => i.category)),
    receiptImageUrl: dataUrl,
    ...(inboundInvoiceId ? { inboundInvoiceId } : {}),
    items,
  };
}

// ---------------------------------------------------------------------------
// Digital invoices imported by hand (XML, Hacienda response and/or PDF picked
// from the device). Stored like emailed invoices so the purchase shows the same
// preview, zip and full export columns.
// ---------------------------------------------------------------------------

export interface DigitalInvoiceBundle {
  /** Id of the inbound_invoices row created on save */
  id: string;
  factura?: File;
  respuesta?: File;
  pdf?: File;
  clave?: string | null;
  issuer?: string | null;
  total?: number | null;
  issuedAt?: string | null;
  haciendaStatus?: string | null;
}

/** Saves the files and the invoice row. Returns the row id, or null when it could not be stored. */
export async function saveDigitalInvoice(sb: SupabaseClient, householdId: string, bundle: DigitalInvoiceBundle): Promise<string | null> {
  const upload = async (file: File | undefined, suffix: string, contentType: string): Promise<string | null> => {
    if (!file) return null;
    const path = `${householdId}/${bundle.id}${suffix}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType, upsert: true });
    return error ? null : path;
  };
  const [xmlPath, responsePath, pdfPath] = await Promise.all([
    upload(bundle.factura, '.xml', 'application/xml'),
    upload(bundle.respuesta, '_respuesta.xml', 'application/xml'),
    upload(bundle.pdf, '.pdf', 'application/pdf'),
  ]);
  if (!xmlPath && !pdfPath) return null;
  const missing: InboundPart[] = [];
  if (!xmlPath) missing.push('factura');
  if (!responsePath) missing.push('respuesta');
  if (!pdfPath) missing.push('pdf');
  const fileNames: Partial<Record<InboundPart, string>> = {};
  if (bundle.factura) fileNames.factura = bundle.factura.name;
  if (bundle.respuesta) fileNames.respuesta = bundle.respuesta.name;
  if (bundle.pdf) fileNames.pdf = bundle.pdf.name;
  const { error } = await sb.from('inbound_invoices').insert({
    id: bundle.id,
    household_id: householdId,
    sender: 'manual',
    subject: bundle.pdf?.name ?? bundle.factura?.name ?? null,
    clave: bundle.clave ?? null,
    issuer: bundle.issuer ?? null,
    total: bundle.total ?? null,
    issued_at: bundle.issuedAt ?? null,
    status: 'imported',
    processed_at: new Date().toISOString(),
    xml_path: xmlPath,
    response_path: responsePath,
    pdf_path: pdfPath,
    file_names: fileNames,
    hacienda_status: bundle.haciendaStatus ?? null,
    is_complete: missing.length === 0,
    missing,
  });
  if (error) {
    // Uploaded files without a row would be orphans
    await sb.storage.from(BUCKET).remove([xmlPath, responsePath, pdfPath].filter((p): p is string => Boolean(p)));
    return null;
  }
  return bundle.id;
}

/** True when the household already has this invoice (same Hacienda key), imported or waiting. */
export async function invoiceAlreadyRegistered(sb: SupabaseClient, householdId: string, clave: string): Promise<boolean> {
  const { data } = await sb
    .from('inbound_invoices')
    .select('id')
    .eq('household_id', householdId)
    .eq('clave', clave)
    .in('status', ['pending', 'imported'])
    .limit(1);
  return (data?.length ?? 0) > 0;
}
