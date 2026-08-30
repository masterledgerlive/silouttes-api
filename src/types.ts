export const ROLES = ["member", "publisher", "agent"] as const;
export type Role = (typeof ROLES)[number];

/** Canonical inventory statuses. New items start Unsorted. Only LIVE is public. */
export const STATUSES = [
  "Unsorted",
  "Holding",
  "Ready to sell",
  "LIVE",
  "LIVE to buyers",
  "Personal keep",
  "Sold",
  "Cut up",
] as const;
export type Status = (typeof STATUSES)[number];

/** Frontend disposition keys from silouttesv258.html */
export const DISPOSITION_KEYS = [
  "inbox",
  "hold",
  "sale",
  "listed",
  "keep",
  "sold",
  "cutup",
] as const;

export const STATUS_LIVE = "LIVE to buyers";
export const STATUS_DEFAULT = "Unsorted";

export const DISPOSITION_TO_STATUS: Record<string, Status> = {
  inbox: "Unsorted",
  hold: "Holding",
  sale: "Ready to sell",
  listed: "LIVE to buyers",
  keep: "Personal keep",
  sold: "Sold",
  cutup: "Cut up",
  Unsorted: "Unsorted",
  Holding: "Holding",
  "Ready to sell": "Ready to sell",
  LIVE: "LIVE",
  "LIVE to buyers": "LIVE to buyers",
  "Personal keep": "Personal keep",
  Sold: "Sold",
  "Cut up": "Cut up",
};

export function isLiveStatus(status: string): boolean {
  return status === "LIVE" || status === "LIVE to buyers" || status === "listed";
}

export function normalizeStatus(raw: unknown): Status | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const mapped = DISPOSITION_TO_STATUS[raw.trim()];
  return mapped ?? null;
}

export type User = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: Role;
  googleId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Card = {
  id?: string;
  name?: string;
  set?: string;
  num?: string;
  img?: string | null;
};

export type Variant = {
  id?: string;
  name?: string;
  author?: string;
  notes?: string;
  cuts?: unknown;
  approved?: boolean;
  forSale?: boolean;
  priceUSD?: number | null;
  createdAt?: string;
  objects?: unknown[];
};

export type VariantPayload = {
  kind: "silouttes-variant";
  version: 1;
  exported: string;
  card: Card;
  variant: Variant;
};

export type InventoryItem = {
  id: string;
  ownerId: string;
  status: string;
  payload: VariantPayload;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
};

export type PublicUser = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: Role;
};

export type AppConfig = {
  nodeEnv: string;
  port: number;
  authSecret: string;
  agentApiKey: string;
  publicAppUrl: string;
  corsOrigins: string[];
  googleClientId: string;
  googleClientSecret: string;
  resendApiKey: string;
  authFromEmail: string;
  dataDir: string;
  sessionCookieName: string;
  devAuth: boolean;
  testLoginEmail: string;
  databaseUrl: string;
};
