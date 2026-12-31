export type Locale =
  | "en"
  | "ta"
  | "hi"
  | "ml"
  | "kn"
  | "te"
  | "si"
  | "ne"
  | "ar"
  | "fr"
  | "es"
  | "pt"
  | "id"
  | "th"
  | "de"
  | "sw"
  | "nl"
  | "it";
export interface Item {
  stockLocations?: string[];
  id: string;
  name: string;
  price: number;
  code: string;
  barcode?: string;
  barcodes?: string[];
  category: string;
  visual: string;
  image?: string;
  imageRevision?: string;
  shape?: "circle" | "square" | "diamond";
  taxBps: number;
  taxInclusive: boolean;
  active: boolean;
  variant?: {
    group: string;
    axis: string;
    value: string;
    parent: string;
    ids: string[];
  };
  groups?: {
    id: string;
    name: string;
    min: number;
    max: number;
    choices: { name: string; delta: number }[];
  }[];
  requiresConfiguration?: boolean;
  catalogueDiscount?: object;
  quantityScale?: 1000;
  unit?: string;
}
export interface Line {
  details?: import("./saleActions").Details;
  savings?: { item: number; sale: number };
  receiptOnly?: boolean;
  /** Device-local staff context. Never sent to the till or rendered on a receipt. */
  staffNote?: string;
  picks?: number[][];
  adjustment?: {
    original: number;
    reason: string;
    approval?: string;
    expires?: string;
    approvedQuantity?: number;
  };
  cataloguePriced?: boolean;
  id: string;
  snapshotVersion?: string;
  offlineUntil?: string;
  itemId?: string;
  name: string;
  quantity: number;
  quantityScale?: 1000;
  unit?: string;
  price: number;
  taxBps: number;
  taxInclusive: boolean;
}
export interface Customer {
  id: string;
  name: string;
  phone: string;
}
export interface Cart {
  creditedName?: string;
  details?: import("./saleActions").Details;
  tenderPlan?: import("./tenders").TenderPlan;
  holdLabel?: string;
  id: string;
  lines: Line[];
  customer?: Customer;
  createdAt: string;
}
export interface UpiAccount {
  id: string;
  name: string;
  vpa: string;
  active: boolean;
  verification: "manual" | "provider";
}
export interface Shop {
  id: string;
  branchId: string;
  name: string;
  branchName: string;
  timeZone?: string;
  currency: string;
  countryCode?: string;
  staffId: string;
  staffName: string;
  mode: "training" | "live";
  baseUrl?: string;
  /** Server-authenticated routes sharing credentials and a deduplication ledger. */
  connection?: { idempotencyScope: string; local?: string; remote?: string };
  snapshotVersion: string;
  offlineUntil: string;
  historyPolicy?: { days: number; maxReceipts: number };
  receiptProfile?: {
    version: string;
    data: Record<string, unknown>;
    assetsComplete: boolean;
  } | null;
  quickDefaults?: { name: string; method: "cash" | "card" | "upi" | "review" };
  quickTaxBps: number;
  quickTaxInclusive: boolean;
  permissions: {
    quickStock?: boolean;
    inventoryWrite?: boolean;
    supplierRead?: boolean;
    sell: boolean;
    quickSale: boolean;
    customerWrite: boolean;
    customerLookup?: boolean;
    itemWrite: boolean;
    priceOverride: boolean;
    managerPrice?: boolean;
    manualUpi: boolean;
    splitUpi?: boolean;
    voidLine?: boolean;
    receiptPrint?: boolean;
  };
  discountLimit?: number;
  saleActions?: import("./saleActions").Policy;
  tenderMethods?: import("./tenders").TenderMethod[];
  paymentMethods?: ("cash" | "card" | "upi")[];
  razorpay?: { id: string; test: boolean };
  upiAccounts: UpiAccount[];
  defaultUpiAccountId?: string;
  capabilities: {
    inventory?: boolean;
    aiAssist?: boolean;
    saleSync: boolean;
    tillProof?: boolean;
    devicePairing: boolean;
    tillPrint: boolean;
    receiptCounters?: boolean;
    printStatus?: boolean;
    cloudDelivery?: boolean;
    terminal: boolean;
  };
}
export type GatewayPayment = (
  { method: "upi" } | { method: "split"; cashAmount: number; upiAmount: number }
) & { gatewayId: string } & (
    { status: "awaiting-provider" } | { status: "verified"; reference: string }
  );
export type Payment =
  | { method: "multiple"; rows: import("./tenders").SavedTender[] }
  | GatewayPayment
  | {
      method: "split";
      cashAmount: number;
      upiAmount: number;
      account: UpiAccount;
      status: "staff-confirmed";
      reference: string;
    }
  | { method: "card"; status: "staff-confirmed"; reference?: string }
  | { method: "cash"; received: number; change: number }
  | {
      method: "upi";
      account: UpiAccount;
      status: "staff-confirmed";
      reference: string;
    };
export interface Sale {
  timeZone?: string;
  /** Device receipt wording captured at checkout; never a server command. */
  receiptWording?: {
    locale: Locale;
    values: Record<string, string>;
    sources?: Record<string, string>;
  };
  id: string;
  snapshotVersion?: string;
  tillPrint?: "pending" | "queued";
  receiptCounter?: { id: string; scope: string };
  shopId: string;
  branchId: string;
  staffId: string;
  cart: Cart;
  total: number;
  tax: number;
  payment: Payment;
  createdAt: string;
  currency: string;
  receipt: string;
  training: boolean;
  sync: "pending" | "synced" | "review";
  serverId?: string;
  cloudReceivedAt?: string;
}
export interface Outbox {
  id: string;
  saleId: string;
  authority: string;
  shopId: string;
  branchId: string;
  attempts: number;
  nextAttemptAt: number;
  error?: string;
  state: "pending" | "review";
}
export interface Settings {
  counters?: Record<string, { id: string; name: string }>;
  locale: Locale;
  printer: "system" | "till" | "bluetooth";
  directPrinter?: {
    address: string;
    name: string;
    width: 384 | 576;
    /** ESC/POS connector selection: 0 = pin 2, 1 = pin 5. Disabled by default. */
    cashDrawer?: 0 | 1;
  };
  autoPrint: boolean;
}
export interface DirectPrintJob {
  id: string;
  saleId: string;
  printer: NonNullable<Settings["directPrinter"]>;
  state:
    "queued" | "sending" | "submitted" | "unknown" | "failed" | "confirmed";
  attempts: number;
  /** Only the initial cash receipt may pulse the attached drawer. */
  drawerPulse?: 0 | 1;
  updatedAt: string;
}
export interface SessionData {
  upiDraft?: Sale | null;
  favourites?: string[];
  catalogue: { count: number; imageCount: number; categories: string[] };
  catalogueUpdatedAt?: string;
  shop: Shop | null;
  items: Item[];
  cart: Cart;
  held: Cart[];
  sales: Sale[];
  outbox: Outbox[];
  settings: Settings;
  customers: Customer[];
}
