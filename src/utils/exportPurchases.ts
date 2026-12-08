// ============================================================================
// Purchase export (Excel .xlsx, PDF and CSV) with the columns of Costa Rica's
// electronic invoices (Hacienda). Purchases that came with the invoice XML
// (by email or uploaded) fill every field; photos and manual entries fill what
// the app knows (date, store, totals, IVA) and leave the rest empty.
//
// Left out on purpose: "Estado Respuesta Receptor" (Canastica doesn't send the
// receiver's acceptance message to Hacienda). In its place: "Estado Hacienda".
// ============================================================================
import type { SupabaseClient } from '@supabase/supabase-js';
import { CurrencyCode, HouseholdMember, LanguageCode, Purchase, purchaseTypeLabel } from '../types/grocery';
import { parseInvoiceHeader, type InvoiceHeader } from '../lib/invoiceHeader';
import { receiptFileKind } from './receiptFile';
import { CRC_TO_USD_RATE, translateCategory } from './formatters';
import { unitShort } from '../lib/units';

export type ExportFormat = 'xlsx' | 'pdf' | 'csv';

type Kind = 'text' | 'money' | 'number' | 'date';

interface Column {
  key: string;
  /** [Spanish, English] */
  header: [string, string];
  kind: Kind;
  width: number;
  /** Extra column added by Canastica (not in Hacienda's list) */
  extra?: boolean;
}

/** Hacienda's columns (in the usual order) followed by Canastica's extras. */
export const EXPORT_COLUMNS: Column[] = [
  { key: 'tipo', header: ['Tipo', 'Type'], kind: 'text', width: 22 },
  { key: 'consecutivo', header: ['Número consecutivo', 'Consecutive number'], kind: 'text', width: 22 },
  { key: 'fecha', header: ['Fecha de emisión', 'Issue date'], kind: 'date', width: 13 },
  { key: 'hora', header: ['Hora de emisión', 'Issue time'], kind: 'text', width: 11 },
  { key: 'cedula', header: ['Cédula del emisor', 'Issuer ID'], kind: 'text', width: 15 },
  { key: 'emisor', header: ['Nombre del emisor', 'Issuer name'], kind: 'text', width: 30 },
  { key: 'telefono', header: ['Teléfono del emisor', 'Issuer phone'], kind: 'text', width: 15 },
  { key: 'correo', header: ['Correo del emisor', 'Issuer email'], kind: 'text', width: 28 },
  { key: 'moneda', header: ['Moneda', 'Currency'], kind: 'text', width: 8 },
  { key: 'descuentos', header: ['Total descuentos', 'Total discounts'], kind: 'money', width: 14 },
  { key: 'gravado1', header: ['Total gravado 1%', 'Taxable total 1%'], kind: 'money', width: 14 },
  { key: 'iva1', header: ['Total IVA 1%', 'VAT 1%'], kind: 'money', width: 12 },
  { key: 'gravado13', header: ['Total gravado 13%', 'Taxable total 13%'], kind: 'money', width: 15 },
  { key: 'iva13', header: ['Total IVA 13%', 'VAT 13%'], kind: 'money', width: 13 },
  { key: 'ivaTotal', header: ['Total IVA', 'Total VAT'], kind: 'money', width: 15 },
  { key: 'gravado', header: ['Total gravado', 'Taxable total'], kind: 'money', width: 14 },
  { key: 'exento', header: ['Total exento', 'Exempt total'], kind: 'money', width: 13 },
  { key: 'otrosCargos', header: ['Total otros cargos', 'Other charges'], kind: 'money', width: 15 },
  { key: 'sinIva', header: ['Total sin IVA', 'Total before VAT'], kind: 'money', width: 14 },
  { key: 'total', header: ['Total general', 'Grand total'], kind: 'money', width: 14 },
  { key: 'tipoCompra', header: ['Tipo de compra', 'Purchase type'], kind: 'text', width: 16 },
  { key: 'clave', header: ['Clave', 'Key (clave)'], kind: 'text', width: 54 },
  { key: 'actividad', header: ['Código de actividad', 'Activity code'], kind: 'text', width: 14 },
  { key: 'sucursal', header: ['Sucursal', 'Branch'], kind: 'text', width: 9 },
  { key: 'observacion', header: ['Observación', 'Notes'], kind: 'text', width: 30 },
  { key: 'ivaBonificacion', header: ['IVA cobrado en bonificación', 'VAT charged on bonus items'], kind: 'money', width: 16 },
  // Extras
  { key: 'estadoHacienda', header: ['Estado en Hacienda', 'Hacienda status'], kind: 'text', width: 14, extra: true },
  { key: 'comercio', header: ['Comercio', 'Store'], kind: 'text', width: 22, extra: true },
  { key: 'nombreComercial', header: ['Nombre comercial', 'Trade name'], kind: 'text', width: 22, extra: true },
  { key: 'condicion', header: ['Condición de venta', 'Sale condition'], kind: 'text', width: 14, extra: true },
  { key: 'medioPago', header: ['Medio de pago', 'Payment method'], kind: 'text', width: 16, extra: true },
  { key: 'tipoCambio', header: ['Tipo de cambio', 'Exchange rate'], kind: 'number', width: 11, extra: true },
  { key: 'totalColones', header: ['Total en colones', 'Total in colones'], kind: 'money', width: 14, extra: true },
  { key: 'articulos', header: ['Artículos', 'Items'], kind: 'number', width: 10, extra: true },
  { key: 'categoria', header: ['Categoría principal', 'Main category'], kind: 'text', width: 20, extra: true },
  { key: 'pagadoPor', header: ['Pagado por', 'Paid by'], kind: 'text', width: 16, extra: true },
  { key: 'origen', header: ['Origen', 'Source'], kind: 'text', width: 16, extra: true },
];

/** The only columns the export shows, in this order (Samuel, 2026-12-08). The rest still feed the summary. */
const USD_KEYS = ['gravado1', 'iva1', 'gravado13', 'iva13', 'total'];
const SHOWN_KEYS = ['consecutivo', 'fecha', 'cedula', 'emisor', 'gravado1', 'iva1', 'gravado13', 'iva13', 'total', 'tipoCompra'];

const headerOf = (c: Column, lang: LanguageCode) => c.header[lang === 'en' ? 1 : 0];

// Values the export writes in Spanish, with their English version
const EN_VALUES: Record<string, string> = {
  'Factura electrónica': 'Electronic invoice',
  'Tiquete electrónico': 'Electronic ticket',
  'Nota de crédito electrónica': 'Electronic credit note',
  'Nota de débito electrónica': 'Electronic debit note',
  'Factura electrónica de compra': 'Electronic purchase invoice',
  'Factura electrónica de exportación': 'Electronic export invoice',
  'Recibo electrónico de pago': 'Electronic payment receipt',
  'Foto de factura': 'Receipt photo',
  'Registro manual': 'Manual entry',
  'Factura por correo': 'Invoice by email',
  'Archivo XML': 'XML file',
  'PDF de factura': 'Invoice PDF',
  Aceptado: 'Accepted',
  Rechazado: 'Rejected',
  'Aceptado parcialmente': 'Partially accepted',
  Contado: 'Cash sale',
  Crédito: 'Credit',
  Consignación: 'Consignment',
  Apartado: 'Layaway',
  Otros: 'Other',
  Efectivo: 'Cash',
  Tarjeta: 'Card',
  Cheque: 'Check',
  Transferencia: 'Transfer',
  'Recaudado por terceros': 'Collected by third parties',
  'SINPE Móvil': 'SINPE Móvil',
  'Plataforma digital': 'Digital platform',
};

/** Translates a value the export writes (comma-separated lists too). */
function tv(value: string | null | undefined, lang: LanguageCode): string | null {
  if (!value) return null;
  if (lang !== 'en') return value;
  return value
    .split(', ')
    .map((part) => EN_VALUES[part] ?? part)
    .join(', ');
}

type Cell = string | number | null;
type Row = Record<string, Cell>;

interface PurchaseSource {
  purchase: Purchase;
  header: InvoiceHeader | null;
  haciendaStatus: string | null;
  origin: string;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Finds the invoice XML behind each purchase (email invoice or uploaded XML) and reads it. */
async function loadSources(purchases: Purchase[], sb: SupabaseClient | null | undefined): Promise<PurchaseSource[]> {
  const inboundIds = purchases.map((p) => p.inboundInvoiceId).filter((id): id is string => Boolean(id));
  const inbound = new Map<string, { xml_path: string | null; hacienda_status: string | null }>();
  if (sb && inboundIds.length > 0) {
    for (let i = 0; i < inboundIds.length; i += 100) {
      const { data } = await sb
        .from('inbound_invoices')
        .select('id, xml_path, hacienda_status')
        .in('id', inboundIds.slice(i, i + 100));
      for (const row of data ?? []) inbound.set(row.id as string, row as { xml_path: string | null; hacienda_status: string | null });
    }
  }

  return mapLimit(purchases, 6, async (purchase): Promise<PurchaseSource> => {
    let xml: string | null = null;
    let haciendaStatus: string | null = null;
    let origin = purchase.receiptImageUrl ? 'Foto de factura' : 'Registro manual';
    try {
      const linked = purchase.inboundInvoiceId ? inbound.get(purchase.inboundInvoiceId) : undefined;
      if (linked) {
        origin = 'Factura por correo';
        haciendaStatus = linked.hacienda_status;
        if (linked.xml_path && sb) {
          const { data } = await sb.storage.from('inbound-invoices').download(linked.xml_path);
          xml = data ? await data.text() : null;
        }
      } else if (purchase.receiptImageUrl && receiptFileKind(purchase.receiptImageUrl) === 'xml') {
        origin = 'Archivo XML';
        const res = await fetch(purchase.receiptImageUrl);
        xml = res.ok ? await res.text() : null;
      } else if (purchase.receiptImageUrl && receiptFileKind(purchase.receiptImageUrl) === 'pdf') {
        origin = 'PDF de factura';
      }
    } catch {
      xml = null;
    }
    return { purchase, header: xml ? parseInvoiceHeader(xml) : null, haciendaStatus, origin };
  });
}

function mainCategory(purchase: Purchase, lang: LanguageCode): string {
  const byCat = new Map<string, number>();
  for (const it of purchase.items) byCat.set(it.category, (byCat.get(it.category) ?? 0) + it.totalPrice);
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? translateCategory(top[0] as Purchase['items'][number]['category'], lang) : '';
}

function capitalize(v: string | null): string {
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : '';
}

function toRow(src: PurchaseSource, members: Map<string, string>, lang: LanguageCode): Row {
  const { purchase: p, header: h } = src;
  const ivaTotal = h ? h.totalTax : p.taxes;
  const total = h ? h.total : p.totalAmount;
  return {
    tipo: tv(h?.docType ?? src.origin, lang),
    consecutivo: h?.consecutive ?? null,
    fecha: h?.issuedDate || p.purchaseDate,
    hora: h?.issuedTime || null,
    cedula: h?.issuerId || null,
    emisor: h?.issuerName || p.supermarket,
    telefono: h?.issuerPhone || null,
    correo: h?.issuerEmail || null,
    moneda: h?.currency ?? 'CRC',
    descuentos: r2(h ? h.totalDiscounts : p.discounts),
    gravado1: h ? h.taxed1 : null,
    iva1: h ? h.iva1 : null,
    gravado13: h ? h.taxed13 : null,
    iva13: h ? h.iva13 : null,
    ivaTotal: r2(ivaTotal),
    gravado: h ? h.totalTaxed : null,
    exento: h ? h.totalExempt : null,
    otrosCargos: h ? h.totalOtherCharges : null,
    sinIva: r2(total - ivaTotal),
    total: r2(total),
    tipoCompra: purchaseTypeLabel(p.purchaseType, lang),
    clave: h?.clave || null,
    actividad: h?.activityCode || null,
    sucursal: h?.branch || null,
    observacion: p.notes ?? null,
    ivaBonificacion: h ? h.ivaOnBonus : null,
    estadoHacienda: tv(capitalize(src.haciendaStatus), lang),
    comercio: p.supermarket,
    nombreComercial: h?.issuerTradeName || null,
    condicion: tv(h?.saleCondition, lang),
    medioPago: tv(h?.paymentMethods, lang),
    tipoCambio: h && h.currency !== 'CRC' ? h.exchangeRate : null,
    totalColones: r2(h && h.currency !== 'CRC' ? h.total * h.exchangeRate : p.totalAmount),
    totalUsd: r2((h && h.currency !== 'CRC' ? h.total * h.exchangeRate : p.totalAmount) / CRC_TO_USD_RATE),
    articulos: p.items.length,
    categoria: mainCategory(p, lang),
    pagadoPor: members.get(p.createdBy) ?? (lang === 'en' ? 'Former member' : 'Ex miembro'),
    origen: tv(src.origin, lang),
  };
}

/** Each money column also in dollars (from colones), for the "<key>Usd" columns shown when the app is in USD */
function withUsd(row: Row, src: PurchaseSource): Row {
  const h = src.header;
  const toCrc = h && h.currency !== 'CRC' ? h.exchangeRate : 1;
  const out: Row = { ...row };
  for (const k of USD_KEYS) {
    const v = row[k];
    out[`${k}Usd`] = typeof v === 'number' ? r2((v * toCrc) / CRC_TO_USD_RATE) : null;
  }
  return out;
}

const ITEM_COLUMNS: Column[] = [
  { key: 'fecha', header: ['Fecha', 'Date'], kind: 'date', width: 12 },
  { key: 'comercio', header: ['Comercio', 'Store'], kind: 'text', width: 22 },
  { key: 'tipoCompra', header: ['Tipo de compra', 'Purchase type'], kind: 'text', width: 16 },
  { key: 'producto', header: ['Producto', 'Product'], kind: 'text', width: 34 },
  { key: 'enFactura', header: ['Texto en factura', 'Receipt text'], kind: 'text', width: 28 },
  { key: 'categoria', header: ['Categoría', 'Category'], kind: 'text', width: 20 },
  { key: 'cantidad', header: ['Cantidad', 'Quantity'], kind: 'number', width: 10 },
  { key: 'unidad', header: ['Unidad', 'Unit'], kind: 'text', width: 9 },
  { key: 'precio', header: ['Precio unitario', 'Unit price'], kind: 'money', width: 14 },
  { key: 'total', header: ['Total', 'Total'], kind: 'money', width: 14 },
  { key: 'gasto', header: ['Gasto', 'Expense'], kind: 'text', width: 12 },
  { key: 'de', header: ['De', 'Owner'], kind: 'text', width: 14 },
  { key: 'clave', header: ['Clave', 'Key (clave)'], kind: 'text', width: 54 },
];

function itemRows(sources: PurchaseSource[], members: Map<string, string>, lang: LanguageCode): Row[] {
  return sources.flatMap(({ purchase: p, header: h }) =>
    p.items.map((it) => ({
      fecha: p.purchaseDate,
      comercio: p.supermarket,
      tipoCompra: purchaseTypeLabel(p.purchaseType, lang),
      producto: it.normalizedName,
      enFactura: it.rawReceiptName && it.rawReceiptName !== 'MANUAL' ? it.rawReceiptName : null,
      categoria: translateCategory(it.category, lang),
      cantidad: it.quantity,
      unidad: unitShort(it.unit),
      precio: r2(it.unitPrice),
      total: r2(it.totalPrice),
      gasto: it.isShared ? (lang === 'en' ? 'Shared' : 'Compartido') : 'Personal',
      de: it.isShared ? null : members.get(it.assignedTo ?? p.createdBy) ?? null,
      clave: h?.clave || null,
    }))
  );
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ---------------------------------- XLSX ---------------------------------- */

async function writeXlsx(rows: Row[], items: Row[], columns: Column[], title: string, fileName: string, lang: LanguageCode) {
  const en = lang === 'en';
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Canastica';
  wb.created = new Date();

  const addSheet = (name: string, sheetColumns: Column[], data: Row[], totalsKeys: string[]) => {
    const columns = sheetColumns;
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = columns.map((c) => ({ header: headerOf(c, lang), key: c.key, width: c.width }));
    for (const r of data) {
      const values: Record<string, unknown> = {};
      for (const c of columns) {
        const v = r[c.key];
        values[c.key] = c.kind === 'date' && typeof v === 'string' && v ? new Date(`${v}T00:00:00`) : v ?? null;
      }
      ws.addRow(values);
    }
    columns.forEach((c, idx) => {
      const col = ws.getColumn(idx + 1);
      if (c.kind === 'money') col.numFmt = '#,##0.00';
      if (c.kind === 'date') col.numFmt = 'yyyy-mm-dd';
      if (c.kind === 'text') col.alignment = { vertical: 'top', wrapText: false };
    });
    const header = ws.getRow(1);
    header.height = 30;
    header.eachCell((cell, colNumber) => {
      const extra = columns[colNumber - 1]?.extra;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: extra ? 'FF74A03A' : 'FF4F7F27' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FF2E481B' } } };
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    if (data.length > 0 && totalsKeys.length > 0) {
      const totals: Record<string, unknown> = { [columns[0].key]: en ? 'Totals' : 'Totales' };
      const first = 2;
      const last = data.length + 1;
      for (const key of totalsKeys) {
        const idx = columns.findIndex((c) => c.key === key);
        if (idx < 0) continue;
        const letter = ws.getColumn(idx + 1).letter;
        totals[key] = { formula: `SUBTOTAL(9,${letter}${first}:${letter}${last})` };
      }
      const row = ws.addRow(totals);
      row.font = { bold: true };
      row.eachCell((cell) => {
        cell.border = { top: { style: 'thin', color: { argb: 'FF4F7F27' } } };
      });
      row.getCell(1).numFmt = '@';
    }
    return ws;
  };

  const moneyKeys = columns.filter((c) => c.kind === 'money').map((c) => c.key);
  addSheet(en ? 'Receipts' : 'Comprobantes', columns, rows, moneyKeys);
  addSheet(en ? 'Items' : 'Productos', ITEM_COLUMNS, items, ['total']);

  // Summary by purchase type
  const byType = new Map<string, { count: number; total: number; iva: number }>();
  for (const r of rows) {
    const k = String(r.tipoCompra ?? '');
    const cur = byType.get(k) ?? { count: 0, total: 0, iva: 0 };
    cur.count += 1;
    cur.total += Number(r.totalColones ?? r.total ?? 0);
    cur.iva += Number(r.ivaTotal ?? 0);
    byType.set(k, cur);
  }
  const summary = wb.addWorksheet(en ? 'Summary' : 'Resumen');
  summary.getCell('A1').value = title;
  summary.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF2E481B' } };
  summary.getCell('A2').value = `${en ? 'Generated' : 'Generado'} ${new Date().toLocaleString(en ? 'en-US' : 'es-CR')}`;
  summary.getCell('A2').font = { italic: true, color: { argb: 'FF687560' } };
  summary.addRow([]);
  const head = summary.addRow(en ? ['Purchase type', 'Receipts', 'Total (₡)', 'VAT (₡)'] : ['Tipo de compra', 'Comprobantes', 'Total (₡)', 'IVA (₡)']);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F7F27' } }));
  for (const [k, v] of [...byType.entries()].sort((a, b) => b[1].total - a[1].total)) {
    summary.addRow([k, v.count, r2(v.total), r2(v.iva)]);
  }
  const tot = summary.addRow([
    'Total',
    rows.length,
    r2([...byType.values()].reduce((s, v) => s + v.total, 0)),
    r2([...byType.values()].reduce((s, v) => s + v.iva, 0)),
  ]);
  tot.font = { bold: true };
  summary.getColumn(1).width = 26;
  summary.getColumn(2).width = 14;
  summary.getColumn(3).width = 18;
  summary.getColumn(3).numFmt = '#,##0.00';
  summary.getColumn(4).width = 16;
  summary.getColumn(4).numFmt = '#,##0.00';

  const buffer = await wb.xlsx.writeBuffer();
  download(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName);
}

/* ----------------------------------- PDF ---------------------------------- */

const fmtMoney = (v: Cell) =>
  v == null || v === '' ? '' : Number(v).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function writePdf(rows: Row[], cols: Column[], title: string, subtitle: string, fileName: string, lang: LanguageCode) {
  const en = lang === 'en';
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(46, 72, 27);
  doc.text(title, 32, 38);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(104, 117, 96);
  doc.text(subtitle, 32, 54);

  const total = rows.reduce((s, r) => s + Number(r.totalColones ?? 0), 0);
  const iva = rows.reduce((s, r) => s + Number(r.ivaTotal ?? 0), 0);
  doc.text(
    en
      ? `${rows.length} receipts · Total ${fmtMoney(total)} CRC · VAT ${fmtMoney(iva)} CRC`
      : `${rows.length} comprobantes · Total ${fmtMoney(total)} CRC · IVA ${fmtMoney(iva)} CRC`,
    pageWidth - 32,
    54,
    { align: 'right' }
  );

  const body = rows.map((r) => cols.map((c) => (c.kind === 'money' ? fmtMoney(r[c.key]) : r[c.key] == null ? '' : String(r[c.key]))));
  const totalsRow = cols.map((c, i) => {
    if (i === 0) return en ? 'Totals' : 'Totales';
    if (c.kind !== 'money') return '';
    return fmtMoney(rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0));
  });

  autoTable(doc, {
    startY: 68,
    head: [cols.map((c) => headerOf(c, lang))],
    body,
    foot: rows.length > 0 ? [totalsRow] : undefined,
    showFoot: 'lastPage',
    theme: 'striped',
    margin: { left: 32, right: 32, bottom: 36 },
    styles: { font: 'helvetica', fontSize: 7, cellPadding: 3, overflow: 'linebreak', valign: 'top' },
    headStyles: { fillColor: [79, 127, 39], textColor: 255, fontStyle: 'bold', halign: 'center', valign: 'middle' },
    footStyles: { fillColor: [228, 239, 208], textColor: [23, 32, 20], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 248, 241] },
    columnStyles: Object.fromEntries(
      cols.map((c, i) => [
        i,
        {
          cellWidth: Math.max(40, Math.min(c.key === 'clave' ? 150 : 120, c.width * 5.2)),
          halign: c.kind === 'money' || c.kind === 'number' ? 'right' : 'left',
        },
      ])
    ),
    // Wide table: continue the remaining columns on the next pages, repeating date and issuer
    horizontalPageBreak: true,
    horizontalPageBreakRepeat: [2, 5],
    didDrawPage: () => {
      const page = doc.getCurrentPageInfo().pageNumber;
      doc.setFontSize(8);
      doc.setTextColor(150, 160, 140);
      doc.text(`Canastica · ${en ? 'page' : 'página'} ${page}`, pageWidth - 32, doc.internal.pageSize.getHeight() - 16, { align: 'right' });
    },
  });

  download(doc.output('blob'), fileName);
}

/* ----------------------------------- CSV ---------------------------------- */

function writeCsv(rows: Row[], columns: Column[], fileName: string, lang: LanguageCode) {
  const esc = (v: Cell) => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => esc(headerOf(c, lang))).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))];
  download(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }), fileName);
}

/* --------------------------------- Entry ---------------------------------- */

export interface ExportPurchasesOptions {
  format: ExportFormat;
  purchases: Purchase[];
  members: HouseholdMember[];
  from: string;
  to: string;
  householdName: string;
  /** Needed to read the XML of invoices received by email */
  sb?: SupabaseClient | null;
  /** Language of headers and values */
  lang?: LanguageCode;
  /** With dollars, a "Total in dollars" column is added */
  currency?: CurrencyCode;
}

/** Builds and downloads the file. Returns how many purchases it included. */
export async function exportPurchases(opts: ExportPurchasesOptions): Promise<number> {
  const selected = opts.purchases
    .filter((p) => p.purchaseDate >= opts.from && p.purchaseDate <= opts.to)
    .sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate));
  if (selected.length === 0) return 0;

  const members = new Map(opts.members.map((m) => [m.id, m.name]));
  const sources = await loadSources(selected, opts.sb);
  const lang: LanguageCode = opts.lang ?? 'es';
  const en = lang === 'en';
  const usd = opts.currency === 'USD';
  const rows = sources.map((s) => (usd ? withUsd(toRow(s, members, lang), s) : toRow(s, members, lang)));
  // In dollars: the original columns stay in colones and each money column gets its dollar twin right after it
  const columns = SHOWN_KEYS.flatMap((k) => {
    const c = EXPORT_COLUMNS.find((col) => col.key === k)!;
    if (!usd || !USD_KEYS.includes(k)) return [c];
    const twin: Column = { ...c, key: `${k}Usd`, header: [`${c.header[0]} (US$)`, `${c.header[1]} (US$)`], extra: true };
    return [c, twin];
  });
  const base = en ? `Canastica_Purchases_${opts.from}_to_${opts.to}` : `Canastica_Compras_${opts.from}_a_${opts.to}`;
  const title = en ? `${opts.householdName} purchases` : `Compras de ${opts.householdName}`;
  const generated = new Date().toLocaleDateString(en ? 'en-US' : 'es-CR');
  const subtitle = en
    ? `${opts.from} to ${opts.to} · generated ${generated}`
    : `Del ${opts.from} al ${opts.to} · generado ${generated}`;

  if (opts.format === 'xlsx') {
    await writeXlsx(rows, itemRows(sources, members, lang), columns, `${title} · ${opts.from} – ${opts.to}`, `${base}.xlsx`, lang);
  } else if (opts.format === 'pdf') await writePdf(rows, columns, title, subtitle, `${base}.pdf`, lang);
  else writeCsv(rows, columns, `${base}.csv`, lang);
  return selected.length;
}
