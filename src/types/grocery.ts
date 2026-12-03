// ============================================================================
// Canastica Domain Types
// ============================================================================

export type UserRole = 'admin' | 'member';
export type BaseUnit = 'ml' | 'g' | 'units';
export type StorageLocation = 'Fridge' | 'Freezer' | 'Dry Pantry' | 'Household';
export type ConfidenceLevel = 'high' | 'medium' | 'low';
export type CurrencyCode = 'CRC' | 'USD';
export type LanguageCode = 'es' | 'en';

export type GroceryCategory =
  | 'Dairy & Eggs'
  | 'Meat & Poultry'
  | 'Produce'
  | 'Bakery'
  | 'Pantry Staples'
  | 'Beverages'
  | 'Snacks'
  | 'Cleaning & Home'
  | 'Personal Care'
  | 'Pharmacy & Health'
  | 'Hardware & Tools'
  | 'Technology'
  | 'Clothing & Shoes'
  | 'Home & Furniture'
  | 'Pets'
  | 'Other';

/** Every category, groceries first. Households created before the non-grocery ones only have the first 9 in the database. */
export const ALL_CATEGORIES: GroceryCategory[] = [
  'Dairy & Eggs',
  'Meat & Poultry',
  'Produce',
  'Bakery',
  'Pantry Staples',
  'Beverages',
  'Snacks',
  'Cleaning & Home',
  'Personal Care',
  'Pharmacy & Health',
  'Hardware & Tools',
  'Technology',
  'Clothing & Shoes',
  'Home & Furniture',
  'Pets',
  'Other',
];

/** Categories that go to the pantry and feed restock predictions. */
export const GROCERY_CATEGORIES: ReadonlySet<GroceryCategory> = new Set<GroceryCategory>([
  'Dairy & Eggs',
  'Meat & Poultry',
  'Produce',
  'Bakery',
  'Pantry Staples',
  'Beverages',
  'Snacks',
  'Cleaning & Home',
  'Personal Care',
  'Pets',
]);

/** What kind of shopping a purchase was. */
export type PurchaseType =
  | 'super'
  | 'ferreteria'
  | 'tecnologia'
  | 'ropa'
  | 'farmacia'
  | 'hogar'
  | 'mascotas'
  | 'restaurante'
  | 'servicios'
  | 'otro';

export const PURCHASE_TYPES: { value: PurchaseType; label: string; labelEn: string }[] = [
  { value: 'super', label: 'Súper y despensa', labelEn: 'Groceries' },
  { value: 'ferreteria', label: 'Ferretería', labelEn: 'Hardware' },
  { value: 'tecnologia', label: 'Tecnología', labelEn: 'Technology' },
  { value: 'ropa', label: 'Ropa y calzado', labelEn: 'Clothing' },
  { value: 'farmacia', label: 'Farmacia y salud', labelEn: 'Pharmacy' },
  { value: 'hogar', label: 'Hogar y muebles', labelEn: 'Home' },
  { value: 'mascotas', label: 'Mascotas', labelEn: 'Pets' },
  { value: 'restaurante', label: 'Restaurante', labelEn: 'Restaurant' },
  { value: 'servicios', label: 'Servicios', labelEn: 'Services' },
  { value: 'otro', label: 'Otro', labelEn: 'Other' },
];

export const purchaseTypeLabel = (t: PurchaseType | undefined, lang: LanguageCode = 'es') => {
  const found = PURCHASE_TYPES.find((p) => p.value === (t ?? 'super'));
  return found ? (lang === 'es' ? found.label : found.labelEn) : t ?? '';
};

export type SupermarketType =
  | 'Cadena Nacional'
  | 'Club Mayorista'
  | 'Abastecedor / Pulpería'
  | 'Feria del Agricultor'
  | 'Carnicería / Especialidad'
  | 'Ferretería'
  | 'Tecnología'
  | 'Tienda de ropa'
  | 'Farmacia'
  | 'Tienda por departamentos'
  | 'Tienda en línea'
  | 'Restaurante'
  | 'Otro';

export interface SupermarketStore {
  id: string;
  name: string;
  type: SupermarketType;
  color: string;
  locationHint?: string;
  isCustom?: boolean;
}

export interface HouseholdMember {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatarUrl: string;
  accentColor: string;
  joinedAt: string;
}

export interface CategoryBudget {
  name: GroceryCategory;
  icon: string;
  color: string;
  monthlyAllocation: number; // Stored in CRC
  aisleOrder: number;
}

const EXTRA_CATEGORY_STYLE: Partial<Record<GroceryCategory, { icon: string; color: string }>> = {
  'Pharmacy & Health': { icon: 'Pill', color: '#0ea5e9' },
  'Hardware & Tools': { icon: 'Hammer', color: '#b45309' },
  Technology: { icon: 'Laptop', color: '#6366f1' },
  'Clothing & Shoes': { icon: 'Shirt', color: '#c026d3' },
  'Home & Furniture': { icon: 'Sofa', color: '#65a30d' },
  Pets: { icon: 'PawPrint', color: '#ea580c' },
  Other: { icon: 'ShoppingBag', color: '#64748b' },
};

/** Adds the categories a household doesn't have yet (no budget assigned), keeping its own first. */
export function withAllCategories(categories: CategoryBudget[]): CategoryBudget[] {
  const have = new Set(categories.map((c) => c.name));
  let order = categories.reduce((max, c) => Math.max(max, c.aisleOrder), 0);
  const missing = ALL_CATEGORIES.filter((name) => !have.has(name)).map((name) => ({
    name,
    icon: EXTRA_CATEGORY_STYLE[name]?.icon ?? 'ShoppingBag',
    color: EXTRA_CATEGORY_STYLE[name]?.color ?? '#64748b',
    monthlyAllocation: 0,
    aisleOrder: ++order,
  }));
  return [...categories, ...missing];
}

export interface Household {
  id: string;
  name: string;
  inviteCode: string;
  monthlyBudget: number; // Stored in CRC (default e.g. 580,000)
  currency: CurrencyCode;
  language: LanguageCode;
  restockLookbackMonths: 3 | 6 | 12;
  restockAlertDays: number;
  minPurchasesForPrediction: number;
  /** Price rise (in %) that triggers a price alert; 10 by default */
  priceAlertThreshold?: number;
  members: HouseholdMember[];
  categories: CategoryBudget[];
  supermarkets: SupermarketStore[];
}

export interface PurchaseItem {
  id: string;
  purchaseId: string;
  rawReceiptName: string; // e.g., "LCH DOS PIN 1L"
  normalizedName: string; // e.g., "Leche Dos Pinos 1L"
  canonicalName: string;  // e.g., "Leche"
  category: GroceryCategory;
  quantity: number;       // e.g., 2
  unit: string;           // e.g., "caja 900ml" or "L" or "gal"
  baseUnitQuantity: number; // total normalized quantity in ml, g, or units (e.g., 1800)
  baseUnit: BaseUnit;     // 'ml' | 'g' | 'units'
  unitPrice: number;      // in CRC
  totalPrice: number;     // in CRC
  isShared: boolean;      // Shared vs. Personal item for Expense Splitting
  assignedTo?: string;    // Member who owns a personal item (defaults to the payer)
  createdBy: string;      // Member ID
  purchaseDate: string;   // ISO Date YYYY-MM-DD
  supermarket: string;
  estimatedShelfLifeDays?: number;
  storageLocation?: StorageLocation;
}

export interface Purchase {
  id: string;
  householdId: string;
  supermarket: string;
  purchaseDate: string; // YYYY-MM-DD
  createdBy: string;    // Member ID
  subtotal: number;     // in CRC
  discounts: number;    // in CRC
  taxes: number;        // in CRC
  totalAmount: number;  // in CRC
  receiptImageUrl: string;
  notes?: string;
  /** Groceries, hardware, technology… ('super' when missing) */
  purchaseType?: PurchaseType;
  /** Email invoice this purchase was imported from (its original files) */
  inboundInvoiceId?: string;
  items: PurchaseItem[];
}

export interface ShoppingListItem {
  id: string;
  name: string;
  canonicalName: string;
  category: GroceryCategory;
  quantity: number;
  unit: string;
  isChecked: boolean;
  checkedBy?: string;
  checkedAt?: string;
  matchedPurchaseId?: string;
  matchedReceiptItemName?: string;
  isPredicted: boolean;
  predictedReason?: string;
  store?: string;         // Where the user plans to buy it (supermarket name)
  createdBy: string;
  createdAt: string;
}

export interface PantryItem {
  id: string;
  name: string;
  canonicalName: string;
  category: GroceryCategory;
  storageLocation: StorageLocation;
  quantityLabel: string;
  baseQuantity: number;
  baseUnit: BaseUnit;
  remainingPercentage: number; // 0 to 100
  purchasedDate: string;
  estimatedExpiryDate: string;
  status: 'available' | 'running_low' | 'ran_out';
  addedBy: string;
  /** Added by checking off a shopping list item (same id); replaced when a receipt brings it */
  fromShoppingList?: boolean;
}

export interface HistoricalIntervalPoint {
  purchaseDate: string;
  nextPurchaseDate: string;
  daysElapsed: number;
  baseQuantityBought: number;
  displayQuantity: string;
  dailyRateInInterval: number;
  recencyWeight: number;
}

export interface RestockPrediction {
  canonicalName: string;
  category: GroceryCategory;
  baseUnit: BaseUnit;
  weightedDailyRate: number;          // Base units per day (e.g. 270 ml/day)
  lastPurchaseDate: string;           // e.g. 5 days ago
  daysSinceLastPurchase: number;
  lastPurchaseBaseQty: number;        // e.g. 1800 ml
  lastPurchaseDisplayQty: string;     // e.g. "1.8 L (1,800 ml)"
  expectedDurationDays: number;       // e.g. 1800 / 270 = 6.7 days
  estimatedDaysRemaining: number;     // e.g. 1.7 -> ~2 days
  confidenceLevel: ConfidenceLevel;   // 'high' | 'medium' | 'low'
  confidenceScore: number;            // 0-100
  purchaseCount: number;              // e.g. 5
  groupedVariants: string[];
  intervals: HistoricalIntervalPoint[];
  feedbackMultiplier: number;
  aiExplanation: string;
  isRunningLowSoon: boolean;
}

export interface UnpredictedProductProgress {
  canonicalName: string;
  category: GroceryCategory;
  purchaseCount: number;
  requiredCount: number;
  groupedVariants: string[];
  lastPurchaseDate: string;
}

export interface AutoCrossOffSummary {
  id: string;
  purchaseId: string;
  supermarket: string;
  crossedOffItems: {
    shoppingListItemId: string;
    shoppingListName: string;
    matchedReceiptItemName: string;
  }[];
  pendingCount: number;
  timestamp: string;
}

export interface ExpenseSettlement {
  id: string;
  fromMemberId: string;
  toMemberId: string;
  amount: number; // in CRC
  note: string;
  settledAt: string;
  evidencePath?: string; // Proof of payment in the private settlement-evidence bucket
}

export interface HouseholdNotification {
  id: string;
  type: 'restock_alert' | 'price_spike' | 'expiry_warning' | 'auto_cross_off' | 'budget_alert';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export const SUPERMARKET_TYPES: SupermarketType[] = [
  'Cadena Nacional',
  'Club Mayorista',
  'Abastecedor / Pulpería',
  'Feria del Agricultor',
  'Carnicería / Especialidad',
  'Ferretería',
  'Tecnología',
  'Tienda de ropa',
  'Farmacia',
  'Tienda por departamentos',
  'Tienda en línea',
  'Restaurante',
  'Otro',
];

const STORE_TYPE_PURCHASE: Partial<Record<SupermarketType, PurchaseType>> = {
  Ferretería: 'ferreteria',
  Tecnología: 'tecnologia',
  'Tienda de ropa': 'ropa',
  Farmacia: 'farmacia',
  Restaurante: 'restaurante',
};

const CATEGORY_PURCHASE: Partial<Record<GroceryCategory, PurchaseType>> = {
  'Hardware & Tools': 'ferreteria',
  Technology: 'tecnologia',
  'Clothing & Shoes': 'ropa',
  'Pharmacy & Health': 'farmacia',
  'Home & Furniture': 'hogar',
  Pets: 'mascotas',
};

/** Best guess of the purchase type: the store's kind first, then what most items are. */
export function inferPurchaseType(storeType: SupermarketType | undefined, categories: GroceryCategory[]): PurchaseType {
  if (storeType && STORE_TYPE_PURCHASE[storeType]) return STORE_TYPE_PURCHASE[storeType]!;
  if (categories.length === 0) return 'super';
  const votes = new Map<PurchaseType, number>();
  for (const c of categories) {
    const t = CATEGORY_PURCHASE[c] ?? (c === 'Other' ? 'otro' : 'super');
    votes.set(t, (votes.get(t) ?? 0) + 1);
  }
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

/** Category a new, empty product starts with for each kind of purchase. */
export function defaultCategoryFor(type: PurchaseType): GroceryCategory {
  const map: Partial<Record<PurchaseType, GroceryCategory>> = {
    ferreteria: 'Hardware & Tools',
    tecnologia: 'Technology',
    ropa: 'Clothing & Shoes',
    farmacia: 'Pharmacy & Health',
    hogar: 'Home & Furniture',
    mascotas: 'Pets',
    restaurante: 'Other',
    servicios: 'Other',
    otro: 'Other',
  };
  return map[type] ?? 'Pantry Staples';
}
