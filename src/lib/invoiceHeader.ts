// ============================================================================
// Header and totals of a Costa Rica electronic invoice (Hacienda XML v4.3/v4.4),
// for exports and the file viewer. Reads local element names (default namespace).
// ============================================================================

function child(parent: Element | Document | null | undefined, name: string): Element | undefined {
  if (!parent) return undefined;
  for (const el of Array.from(parent.children ?? [])) {
    if (el.localName === name) return el;
  }
  return undefined;
}

function path(parent: Element | Document | null | undefined, ...names: string[]): Element | undefined {
  let current: Element | Document | undefined = parent ?? undefined;
  for (const n of names) {
    current = child(current, n);
    if (!current) return undefined;
  }
  return current as Element;
}

function text(parent: Element | Document | null | undefined, ...names: string[]): string {
  return path(parent, ...names)?.textContent?.trim() ?? '';
}

function amount(parent: Element | Document | null | undefined, ...names: string[]): number {
  const value = Number(text(parent, ...names).replace(',', '.'));
  return Number.isFinite(value) ? value : 0;
}

const childrenNamed = (parent: Element | null | undefined, name: string) =>
  Array.from(parent?.children ?? []).filter((el) => el.localName === name);

const DOC_TYPES: Record<string, string> = {
  '01': 'Factura electrónica',
  '02': 'Nota de débito electrónica',
  '03': 'Nota de crédito electrónica',
  '04': 'Tiquete electrónico',
  '05': 'Confirmación de aceptación',
  '06': 'Confirmación de aceptación parcial',
  '07': 'Confirmación de rechazo',
  '08': 'Factura electrónica de compra',
  '09': 'Factura electrónica de exportación',
  '10': 'Recibo electrónico de pago',
};

const ROOT_TYPES: Record<string, string> = {
  FacturaElectronica: 'Factura electrónica',
  TiqueteElectronico: 'Tiquete electrónico',
  NotaCreditoElectronica: 'Nota de crédito electrónica',
  NotaDebitoElectronica: 'Nota de débito electrónica',
  FacturaElectronicaCompra: 'Factura electrónica de compra',
  FacturaElectronicaExportacion: 'Factura electrónica de exportación',
  ReciboElectronicoPago: 'Recibo electrónico de pago',
};

const SALE_CONDITIONS: Record<string, string> = {
  '01': 'Contado',
  '02': 'Crédito',
  '03': 'Consignación',
  '04': 'Apartado',
  '05': 'Arrendamiento con opción de compra',
  '06': 'Arrendamiento financiero',
  '07': 'Cobro a favor de un tercero',
  '08': 'Servicios prestados al Estado',
  '09': 'Pago de servicios prestados al Estado',
  '10': 'Crédito IVA hasta 90 días',
  '11': 'Pago de crédito IVA hasta 90 días',
  '99': 'Otros',
};

const PAYMENT_METHODS: Record<string, string> = {
  '01': 'Efectivo',
  '02': 'Tarjeta',
  '03': 'Cheque',
  '04': 'Transferencia',
  '05': 'Recaudado por terceros',
  '06': 'SINPE Móvil',
  '07': 'Plataforma digital',
  '99': 'Otros',
};

export interface InvoiceHeader {
  /** "Factura electrónica", "Tiquete electrónico"… */
  docType: string;
  clave: string;
  consecutive: string;
  /** Branch (establecimiento) from the consecutive number, e.g. "001" */
  branch: string;
  /** Point of sale (terminal) from the consecutive number, e.g. "00001" */
  terminal: string;
  issuedDate: string; // YYYY-MM-DD
  issuedTime: string; // HH:MM:SS
  activityCode: string;
  issuerId: string;
  issuerName: string;
  issuerTradeName: string;
  issuerPhone: string;
  issuerEmail: string;
  receiverName: string;
  receiverId: string;
  saleCondition: string;
  paymentMethods: string;
  currency: string;
  exchangeRate: number;
  totalDiscounts: number;
  taxed1: number;
  iva1: number;
  taxed13: number;
  iva13: number;
  /** Taxed base and IVA for every rate (%) on the invoice */
  byRate: Record<string, { taxed: number; iva: number }>;
  totalTax: number;
  totalTaxed: number;
  totalExempt: number;
  totalExonerated: number;
  totalNonSubject: number;
  totalOtherCharges: number;
  totalSale: number;
  totalNetSale: number;
  /** IVA of lines given as a gift or bonus where the IVA was still charged (v4.4 discount code 02) */
  ivaOnBonus: number;
  total: number;
  itemCount: number;
  version: string;
}

export interface InvoiceLine {
  description: string;
  code: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  discount: number;
  rate: number | null;
  tax: number;
  total: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

function parse(xml: string): Element | null {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (!root || root.getElementsByTagName('parsererror').length > 0) return null;
    return root;
  } catch {
    return null;
  }
}

/** True when the XML is Hacienda's answer to an invoice (MensajeHacienda), not the invoice. */
export function isHaciendaResponse(xml: string): boolean {
  return parse(xml)?.localName === 'MensajeHacienda';
}

/** Lines of the invoice, as the issuer wrote them. */
export function parseInvoiceLines(xml: string): InvoiceLine[] {
  const root = parse(xml);
  if (!root) return [];
  return childrenNamed(path(root, 'DetalleServicio'), 'LineaDetalle').map((line) => {
    const ivaTaxes = childrenNamed(line, 'Impuesto').filter((t) => text(t, 'Codigo') === '01');
    return {
      description: text(line, 'Detalle'),
      code: childrenNamed(line, 'CodigoComercial').map((c) => text(c, 'Codigo')).find(Boolean) ?? text(line, 'CodigoCABYS') ?? '',
      quantity: amount(line, 'Cantidad'),
      unit: text(line, 'UnidadMedida'),
      unitPrice: amount(line, 'PrecioUnitario'),
      discount: childrenNamed(line, 'Descuento').reduce((s, d) => s + amount(d, 'MontoDescuento'), 0),
      rate: ivaTaxes.length > 0 ? amount(ivaTaxes[0], 'Tarifa') : null,
      tax: ivaTaxes.reduce((s, t) => s + amount(t, 'Monto'), 0),
      total: amount(line, 'MontoTotalLinea'),
    };
  });
}

/** Header and totals of an electronic invoice. Null when the XML isn't one. */
export function parseInvoiceHeader(xml: string): InvoiceHeader | null {
  const root = parse(xml);
  if (!root || root.localName === 'MensajeHacienda') return null;
  const clave = text(root, 'Clave');
  const summary = path(root, 'ResumenFactura');
  if (!clave || !summary) return null;

  const consecutive = text(root, 'NumeroConsecutivo');
  const docCode = consecutive.length >= 10 ? consecutive.slice(8, 10) : '';
  const issued = text(root, 'FechaEmision');
  const issuedTime = /T(\d{2}:\d{2}(:\d{2})?)/.exec(issued)?.[1] ?? '';

  const emisor = path(root, 'Emisor');
  const phoneEl = path(emisor, 'Telefono');
  const phone = phoneEl ? [text(phoneEl, 'CodigoPais'), text(phoneEl, 'NumTelefono')].filter(Boolean).join(' ') : '';
  const emails = childrenNamed(emisor, 'CorreoElectronico')
    .map((el) => el.textContent?.trim() ?? '')
    .filter(Boolean);

  // Taxed base and IVA per rate, from the lines (same for 4.3 and 4.4)
  const byRate: Record<string, { taxed: number; iva: number }> = {};
  let ivaOnBonus = 0;
  const lines = childrenNamed(path(root, 'DetalleServicio'), 'LineaDetalle');
  for (const line of lines) {
    const base = amount(line, 'BaseImponible') || amount(line, 'SubTotal');
    const discountCodes = childrenNamed(line, 'Descuento').map((d) => text(d, 'CodigoDescuento'));
    let lineIva = 0;
    for (const tax of childrenNamed(line, 'Impuesto')) {
      if (text(tax, 'Codigo') !== '01') continue; // only IVA
      const key = String(amount(tax, 'Tarifa'));
      const iva = amount(tax, 'Monto');
      byRate[key] = byRate[key] ?? { taxed: 0, iva: 0 };
      byRate[key].taxed += base;
      byRate[key].iva += iva;
      lineIva += iva;
    }
    if (discountCodes.includes('02')) ivaOnBonus += lineIva;
  }
  for (const k of Object.keys(byRate)) byRate[k] = { taxed: round2(byRate[k].taxed), iva: round2(byRate[k].iva) };

  // MedioPago sits in the root (4.3) or in ResumenFactura (4.4)
  const payments = [...childrenNamed(root, 'MedioPago'), ...childrenNamed(summary, 'MedioPago')]
    .map((el) => text(el, 'TipoMedioPago') || el.textContent?.trim() || '')
    .filter(Boolean)
    .map((code) => PAYMENT_METHODS[code] ?? code);

  return {
    docType: DOC_TYPES[docCode] ?? ROOT_TYPES[root.localName] ?? root.localName,
    clave,
    consecutive,
    branch: consecutive.slice(0, 3),
    terminal: consecutive.slice(3, 8),
    issuedDate: issued.slice(0, 10),
    issuedTime,
    activityCode: text(root, 'CodigoActividadEmisor') || text(root, 'CodigoActividad'),
    issuerId: text(emisor, 'Identificacion', 'Numero'),
    issuerName: text(emisor, 'Nombre'),
    issuerTradeName: text(emisor, 'NombreComercial'),
    issuerPhone: phone,
    issuerEmail: [...new Set(emails)].join(', '),
    receiverName: text(root, 'Receptor', 'Nombre'),
    receiverId: text(root, 'Receptor', 'Identificacion', 'Numero'),
    saleCondition: SALE_CONDITIONS[text(root, 'CondicionVenta')] ?? text(root, 'CondicionVenta'),
    paymentMethods: [...new Set(payments)].join(', '),
    currency: text(summary, 'CodigoTipoMoneda', 'CodigoMoneda') || 'CRC',
    exchangeRate: amount(summary, 'CodigoTipoMoneda', 'TipoCambio') || 1,
    totalDiscounts: amount(summary, 'TotalDescuentos'),
    taxed1: byRate['1']?.taxed ?? 0,
    iva1: byRate['1']?.iva ?? 0,
    taxed13: byRate['13']?.taxed ?? 0,
    iva13: byRate['13']?.iva ?? 0,
    byRate,
    totalTax: amount(summary, 'TotalImpuesto'),
    totalTaxed: amount(summary, 'TotalGravado'),
    totalExempt: amount(summary, 'TotalExento'),
    totalExonerated: amount(summary, 'TotalExonerado'),
    totalNonSubject: amount(summary, 'TotalNoSujeto'),
    totalOtherCharges: amount(summary, 'TotalOtrosCargos'),
    totalSale: amount(summary, 'TotalVenta'),
    totalNetSale: amount(summary, 'TotalVentaNeta'),
    ivaOnBonus: round2(ivaOnBonus),
    total: amount(summary, 'TotalComprobante'),
    itemCount: lines.length,
    version: root.namespaceURI?.match(/v(4\.\d)/)?.[1] ?? '',
  };
}

/** What Hacienda answered in a MensajeHacienda XML: "Aceptado", "Rechazado"… */
export function parseHaciendaAnswer(xml: string): { status: string; detail: string } | null {
  const root = parse(xml);
  if (!root || root.localName !== 'MensajeHacienda') return null;
  const code = text(root, 'Mensaje');
  const status = code === '1' ? 'Aceptado' : code === '2' ? 'Aceptado parcialmente' : code === '3' ? 'Rechazado' : code;
  return { status, detail: text(root, 'DetalleMensaje') };
}
