// The shape of everything the app stores. Every record shares a few common
// fields (id, type, location, who changed it last) so one sync engine and one
// audit log can handle all of them.

import type { LocalDate, MonthKey } from './dates';
import type { Cents } from './money';

export type Category = 'food' | 'paper' | 'beverage' | 'cleaning';
export const CATEGORIES: Category[] = ['food', 'paper', 'beverage', 'cleaning'];
export const CATEGORY_LABEL: Record<Category, string> = {
  food: 'Food',
  paper: 'Paper & packaging',
  beverage: 'Beverage',
  cleaning: 'Cleaning',
};

/** Purchase buckets: the four categories plus money that is real but isn't cost of goods. */
export type Bucket = Category | 'notCogs';
export const BUCKETS: Bucket[] = [...CATEGORIES, 'notCogs'];
export const BUCKET_LABEL: Record<Bucket, string> = {
  ...CATEGORY_LABEL,
  notCogs: 'Not in COGS (tax, deposits, non-inventory)',
};

export type Role = 'manager' | 'counter' | 'owner';
export const ROLE_LABEL: Record<Role, string> = {
  manager: 'Manager',
  counter: 'Counter',
  owner: 'Owner (view only)',
};

export type RecordType =
  | 'location'
  | 'staff'
  | 'vendor'
  | 'item'
  | 'area'
  | 'schedule'
  | 'invoice'
  | 'count'
  | 'month'
  | 'flagres'
  | 'alertres'
  | 'match';

export interface BaseRecord {
  id: string;
  type: RecordType;
  /** null for records every store shares: the catalog, vendors, staff, match memory. */
  locationId: string | null;
  sample?: boolean;
  deleted?: boolean;
  /** Set by the server. */
  version?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface Location extends BaseRecord {
  type: 'location';
  locationId: string; // a location "belongs" to itself
  name: string;
  timezone: string;
  countTiming: 'after-close-last-day' | 'before-open-first-day';
  cutoffWindowDays: number;
  priceChangePct: number;
  bigChangePct: number;
  bigChangeMinCents: Cents;
  missingGraceDays: number;
}

export interface Staff extends BaseRecord {
  type: 'staff';
  locationId: null;
  name: string;
  role: Role;
  active: boolean;
  /** Empty = all locations. */
  locationIds: string[];
}

export interface Vendor extends BaseRecord {
  type: 'vendor';
  locationId: null;
  name: string;
  mainCategory: Category;
  contact?: string;
  notes?: string;
  active: boolean;
}

/** An in-between unit for counting, like a "bag" of 5 lb or a "pallet" of 2,880 bagels. */
export interface PackUnit {
  name: string;
  /** How many count units are in one of these. */
  size: number;
}

export interface Item extends BaseRecord {
  type: 'item';
  locationId: null;
  name: string;
  category: Category;
  /** The smallest unit you count in: each, lb, bagel… */
  countUnit: string;
  /** The unit you buy in: case, box, bag… */
  purchaseUnit: string;
  /** Count units in one purchase unit (e.g. 72 bagels per box). */
  unitsPerPurchase: number;
  /** Cost of one purchase unit, in cents. Updated automatically from approved invoices. */
  costCents: Cents;
  costSource?: { invoiceId: string | null; date: LocalDate | null; manual?: boolean };
  vendorId: string | null;
  vendorCode?: string;
  /** Optional par, in count units. */
  par?: number | null;
  packs: PackUnit[];
  /** Storage areas this item lives in (across all stores). */
  areaIds: string[];
  active: boolean;
  notes?: string;
}

export interface Area extends BaseRecord {
  type: 'area';
  locationId: string;
  name: string;
  sortOrder: number;
  /** Shelf order: item ids in the order you walk past them. */
  itemOrder: string[];
  offsite?: boolean;
}

export interface Schedule extends BaseRecord {
  type: 'schedule';
  locationId: string;
  vendorId: string;
  /** 0 = Sunday … 6 = Saturday */
  weekdays: number[];
  frequency: 'weekly' | 'biweekly';
  /** Alerts start from this date; biweekly weeks count from here too. */
  startDate: LocalDate;
  active: boolean;
}

export type LineKind = 'item' | 'fee' | 'deposit' | 'tax' | 'other';
export const LINE_KIND_LABEL: Record<LineKind, string> = {
  item: 'Inventory item',
  fee: 'Delivery / fuel fee',
  deposit: 'Deposit',
  tax: 'Sales tax',
  other: 'Non-inventory (smallwares, uniforms…)',
};

export interface InvoiceLine {
  id: string;
  description: string;
  vendorCode?: string;
  itemId?: string | null;
  kind: LineKind;
  /** Quantity billed, in the invoice's unit. */
  qty: number;
  unit?: string;
  /** Purchase units per invoice unit (usually 1). */
  unitsPerInvoiceUnit?: number;
  unitPriceCents: Cents;
  /** Extended amount as printed on the invoice. */
  extendedCents: Cents;
  /** Billed but not delivered. */
  shortQty?: number;
  /** Delivered, then sent back. */
  returnedQty?: number;
  /** Category for lines not matched to a catalog item. */
  category?: Category;
  /** The manager confirmed a big price change on this line. */
  priceConfirmed?: boolean;
}

export type InvoiceStatus = 'draft' | 'entered' | 'checked';
export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  entered: 'Entered',
  checked: 'Checked',
};

export interface Attachment {
  key: string;
  name: string;
  contentType: string;
  size: number;
  /** false while the photo is still waiting on the phone to upload. */
  uploaded: boolean;
}

export interface Invoice extends BaseRecord {
  type: 'invoice';
  locationId: string;
  vendorId: string;
  invoiceNumber: string;
  kind: 'invoice' | 'credit';
  invoiceDate: LocalDate;
  deliveryDate: LocalDate;
  /** Total as printed (always positive; a credit memo's kind makes it reduce purchases). */
  totalCents: Cents;
  status: InvoiceStatus;
  entryMode: 'lines' | 'categories';
  lines: InvoiceLine[];
  categoryAmounts: Partial<Record<Bucket, Cents>>;
  /** Month this invoice counts toward. Kept in step with the delivery date by the app. */
  monthKey: MonthKey;
  /** Set when a manager deliberately moved the invoice to a different month. */
  monthOverride?: MonthKey | null;
  cutoffConfirmed?: boolean;
  /** For deliveries on count day: did it arrive before or after the count? */
  countTiming?: 'before' | 'after' | null;
  linkedInvoiceId?: string | null;
  /** Credit memo for shorts/returns already recorded on the original invoice. */
  creditAlreadyRecorded?: boolean;
  duplicateConfirmed?: boolean;
  attachments: Attachment[];
  readByAi?: boolean;
  notes?: string;
  enteredBy?: string | null;
  enteredAt?: string | null;
  checkedBy?: string | null;
  checkedAt?: string | null;
}

export interface CountEntry {
  unit: string;
  qty: number;
  /** Count units per one of this unit at the time of counting (fallback if the unit is renamed). */
  factor: number;
}

export interface CountLine extends BaseRecord {
  type: 'count';
  locationId: string;
  monthKey: MonthKey;
  areaId: string;
  itemId: string;
  entries: CountEntry[];
  countedBy: string;
  countedAt: string;
  note?: string;
  /** Two people saved this same line from different phones. */
  conflict?: { otherBy: string; otherEntries: CountEntry[]; at: string } | null;
}

export interface MonthRecord extends BaseRecord {
  type: 'month';
  locationId: string;
  monthKey: MonthKey;
  status: 'open' | 'closed';
  countDate?: LocalDate | null;
  foodSalesCents?: Cents | null;
  beverageSalesCents?: Cents | null;
  totalSalesCents?: Cents | null;
  laborCents?: Cents | null;
  /** Only for the very first month, typed in from the old spreadsheet. */
  openingInventory?: Partial<Record<Category, Cents>> | null;
  areasDone: string[];
  snapshot?: MonthSnapshot | null;
  closedBy?: string | null;
  closedAt?: string | null;
  history?: { action: 'closed' | 'reopened'; by: string; at: string; reason?: string }[];
}

export interface SnapshotLine {
  itemId: string;
  areaId: string;
  name: string;
  category: Category;
  countUnit: string;
  baseQty: number;
  unitCostCents: number;
  valueCents: Cents;
}

export interface MonthSnapshot {
  lines: SnapshotLine[];
  endingByCategory: Record<Category, Cents>;
  endingByArea: Record<string, Cents>;
  endingTotal: Cents;
  beginningByCategory: Record<Category, Cents>;
  beginningSource: 'previous-month' | 'opening-balance' | 'none' | 'previous-month-open';
  purchasesByCategory: Record<Category, Cents>;
  purchasesByVendor: Record<string, Cents>;
  notCogsCents: Cents;
  cogsByCategory: Record<Category, Cents>;
  foodSalesCents: Cents | null;
  beverageSalesCents: Cents | null;
  totalSalesCents: Cents | null;
  laborCents: Cents | null;
  foodCostPct: number | null;
  paperCostPct: number | null;
  beverageCostPct: number | null;
  primeCostPct: number | null;
  invoiceIds: string[];
}

export interface FlagResolution extends BaseRecord {
  type: 'flagres';
  locationId: string;
  monthKey: MonthKey;
  flagId: string;
  /** The numbers the flag was about when confirmed. If they change, the flag comes back. */
  fingerprint: string;
  resolution: 'confirmed';
  note: string;
  by: string;
  at: string;
}

export interface AlertResolution extends BaseRecord {
  type: 'alertres';
  locationId: string;
  vendorId: string;
  weekStart: LocalDate;
  resolution: 'no-delivery' | 'other';
  note: string;
  by: string;
  at: string;
}

/** "Next time this vendor prints this line, it's this catalog item." */
export interface MatchRule extends BaseRecord {
  type: 'match';
  locationId: null;
  vendorId: string;
  key: string;
  itemId: string | null;
  kind: 'item' | 'other';
  unitsPerInvoiceUnit: number;
}

export type AnyRecord =
  | Location
  | Staff
  | Vendor
  | Item
  | Area
  | Schedule
  | Invoice
  | CountLine
  | MonthRecord
  | FlagResolution
  | AlertResolution
  | MatchRule;

export const DEFAULT_LOCATION_SETTINGS = {
  timezone: 'America/Indiana/Indianapolis',
  countTiming: 'after-close-last-day' as const,
  cutoffWindowDays: 3,
  priceChangePct: 10,
  bigChangePct: 50,
  bigChangeMinCents: 2500,
  missingGraceDays: 1,
};

export const ids = {
  count: (locationId: string, monthKey: MonthKey, areaId: string, itemId: string) =>
    `count:${locationId}:${monthKey}:${areaId}:${itemId}`,
  month: (locationId: string, monthKey: MonthKey) => `month:${locationId}:${monthKey}`,
  flagres: (locationId: string, monthKey: MonthKey, flagId: string) => `flagres:${locationId}:${monthKey}:${flagId}`,
  alertres: (locationId: string, vendorId: string, weekStart: LocalDate) =>
    `alertres:${locationId}:${vendorId}:${weekStart}`,
  match: (vendorId: string, key: string) => `match:${vendorId}:${key}`,
};

export function newId(prefix: string): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return `${prefix}_${rnd}`;
}

export function emptyByCategory(): Record<Category, Cents> {
  return { food: 0, paper: 0, beverage: 0, cleaning: 0 };
}

export function emptyByBucket(): Record<Bucket, Cents> {
  return { food: 0, paper: 0, beverage: 0, cleaning: 0, notCogs: 0 };
}
