// ============================================================================
// Standard units for products (picked from a list, never typed).
// The value stored is the short code; the label is what people read.
// ============================================================================

export interface UnitOption {
  value: string;
  label: string;
  /** Allow decimals in the quantity (weights, volumes, lengths) */
  decimal: boolean;
}

export const UNIT_GROUPS: { label: string; units: UnitOption[] }[] = [
  {
    label: 'Cantidad',
    units: [
      { value: 'unid', label: 'Unidad (unid)', decimal: false },
      { value: 'paq', label: 'Paquete (paq)', decimal: false },
      { value: 'caja', label: 'Caja', decimal: false },
      { value: 'bolsa', label: 'Bolsa', decimal: false },
      { value: 'botella', label: 'Botella', decimal: false },
      { value: 'lata', label: 'Lata', decimal: false },
      { value: 'frasco', label: 'Frasco', decimal: false },
      { value: 'sobre', label: 'Sobre', decimal: false },
      { value: 'rollo', label: 'Rollo', decimal: false },
      { value: 'docena', label: 'Docena', decimal: false },
      { value: 'par', label: 'Par', decimal: false },
      { value: 'juego', label: 'Juego / set', decimal: false },
    ],
  },
  {
    label: 'Peso',
    units: [
      { value: 'g', label: 'Gramos (g)', decimal: true },
      { value: 'kg', label: 'Kilos (kg)', decimal: true },
      { value: 'lb', label: 'Libras (lb)', decimal: true },
      { value: 'oz', label: 'Onzas (oz)', decimal: true },
    ],
  },
  {
    label: 'Volumen',
    units: [
      { value: 'ml', label: 'Mililitros (ml)', decimal: true },
      { value: 'L', label: 'Litros (L)', decimal: true },
      { value: 'gal', label: 'Galones (gal)', decimal: true },
    ],
  },
  {
    label: 'Longitud y área',
    units: [
      { value: 'cm', label: 'Centímetros (cm)', decimal: true },
      { value: 'm', label: 'Metros (m)', decimal: true },
      { value: 'm2', label: 'Metros cuadrados (m²)', decimal: true },
    ],
  },
  {
    label: 'Servicios',
    units: [
      { value: 'h', label: 'Horas (h)', decimal: true },
      { value: 'serv', label: 'Servicio', decimal: false },
    ],
  },
];

export const UNITS: UnitOption[] = UNIT_GROUPS.flatMap((g) => g.units);
const BY_VALUE = new Map(UNITS.map((u) => [u.value, u]));

const ALIASES: Record<string, string> = {
  u: 'unid',
  un: 'unid',
  und: 'unid',
  unid: 'unid',
  unids: 'unid',
  unidad: 'unid',
  unidades: 'unid',
  ud: 'unid',
  uds: 'unid',
  pza: 'unid',
  pieza: 'unid',
  piezas: 'unid',
  ct: 'unid',
  unit: 'unid',
  units: 'unid',
  sp: 'serv',
  paq: 'paq',
  paquete: 'paq',
  paquetes: 'paq',
  pack: 'paq',
  pq: 'paq',
  caja: 'caja',
  cajas: 'caja',
  cj: 'caja',
  bolsa: 'bolsa',
  bolsas: 'bolsa',
  botella: 'botella',
  botellas: 'botella',
  lata: 'lata',
  latas: 'lata',
  frasco: 'frasco',
  frascos: 'frasco',
  sobre: 'sobre',
  sobres: 'sobre',
  rollo: 'rollo',
  rollos: 'rollo',
  docena: 'docena',
  docenas: 'docena',
  doz: 'docena',
  par: 'par',
  pares: 'par',
  juego: 'juego',
  set: 'juego',
  kit: 'juego',
  g: 'g',
  gr: 'g',
  grs: 'g',
  gramo: 'g',
  gramos: 'g',
  kg: 'kg',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kilogramo: 'kg',
  kilogramos: 'kg',
  lb: 'lb',
  lbs: 'lb',
  libra: 'lb',
  libras: 'lb',
  oz: 'oz',
  onza: 'oz',
  onzas: 'oz',
  ml: 'ml',
  mililitro: 'ml',
  mililitros: 'ml',
  cc: 'ml',
  l: 'L',
  lt: 'L',
  lts: 'L',
  litro: 'L',
  litros: 'L',
  gal: 'gal',
  galon: 'gal',
  galones: 'gal',
  cm: 'cm',
  m: 'm',
  mt: 'm',
  mts: 'm',
  metro: 'm',
  metros: 'm',
  m2: 'm2',
  'm²': 'm2',
  h: 'h',
  hr: 'h',
  hrs: 'h',
  hora: 'h',
  horas: 'h',
  serv: 'serv',
  servicio: 'serv',
  servicios: 'serv',
  os: 'serv', // Hacienda "Otros servicios"
};

/** Maps anything people or invoices write ("Lts", "kilos", "Unid") to a standard code. Unknown → "unid". */
export function normalizeUnit(raw: string | null | undefined): string {
  const key = (raw ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\.$/, '');
  if (!key) return 'unid';
  if (BY_VALUE.has(key)) return key;
  if (key === 'l') return 'L';
  if (ALIASES[key]) return ALIASES[key];
  // "caja 900ml", "bolsa 1kg": keep the container
  const first = key.split(/[\s\d]/)[0];
  if (first && ALIASES[first]) return ALIASES[first];
  return 'unid';
}

/** Short label shown next to quantities ("2 kg", "3 unid"). */
export function unitShort(value: string): string {
  return value === 'm2' ? 'm²' : value;
}

export function unitAllowsDecimals(value: string): boolean {
  return BY_VALUE.get(normalizeUnit(value))?.decimal ?? false;
}

/**
 * Cleans a quantity + free-text unit into a standard pair:
 * (1, "1.8 L (1,800 ml)") → (1.8, "L"); (2, "Lts") → (2, "L").
 */
export function standardizeQuantity(quantity: number, unit: string): { quantity: number; unit: string } {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Z²]+)/.exec(unit ?? '');
  if (match) {
    const size = Number(match[1].replace(',', '.'));
    const code = normalizeUnit(match[2]);
    if (Number.isFinite(size) && size > 0) return { quantity: Math.round(size * (quantity || 1) * 1000) / 1000, unit: code };
  }
  return { quantity, unit: normalizeUnit(unit) };
}
