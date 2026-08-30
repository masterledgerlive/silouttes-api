import crypto from "node:crypto";
import type { Request, Response, Router } from "express";
import { Router as makeRouter } from "express";
import { persistDataUrlImage } from "./art.js";
import type { Db } from "./db.js";
import type { AppConfig, InventoryItem, Status, User, VariantPayload } from "./types.js";
import { STATUS_DEFAULT, STATUS_LIVE, isLiveStatus, normalizeStatus } from "./types.js";

type InventoryRow = {
  id: string;
  owner_id: string;
  status: string;
  payload: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
};

function boolish(v: unknown): number | null {
  if (v === true || v === 1 || v === "1") return 1;
  if (v === false || v === 0 || v === "0") return 0;
  if (v == null) return null;
  return v ? 1 : 0;
}

export function parseVariantPayload(body: unknown): VariantPayload | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const src = (raw.payload && typeof raw.payload === "object" ? raw.payload : raw) as Record<string, unknown>;
  const card = src.card;
  const variant = src.variant;
  if (!card || typeof card !== "object" || !variant || typeof variant !== "object") return null;
  const v = variant as Record<string, unknown>;
  const objects = Array.isArray(v.objects) ? v.objects : [];
  const exported =
    typeof src.exported === "string" && src.exported ? src.exported : new Date().toISOString();
  const c = card as Record<string, unknown>;
  return {
    kind: "silouttes-variant",
    version: 1,
    exported: exported,
    card: {
      id: typeof c.id === "string" ? c.id : undefined,
      name: typeof c.name === "string" ? c.name : undefined,
      set: typeof c.set === "string" ? c.set : undefined,
      num: typeof c.num === "string" ? c.num : undefined,
      img: typeof c.img === "string" ? c.img : c.img == null ? null : undefined,
    },
    variant: {
      id: typeof v.id === "string" ? v.id : undefined,
      name: typeof v.name === "string" ? v.name : undefined,
      author: typeof v.author === "string" ? v.author : undefined,
      notes: typeof v.notes === "string" ? v.notes : undefined,
      cuts: v.cuts,
      approved: typeof v.approved === "boolean" ? v.approved : undefined,
      forSale: typeof v.forSale === "boolean" ? v.forSale : undefined,
      priceUSD: typeof v.priceUSD === "number" ? v.priceUSD : v.priceUSD == null ? null : undefined,
      createdAt: typeof v.createdAt === "string" ? v.createdAt : undefined,
      objects: objects,
    },
  };
}

function rewriteArt(payload: VariantPayload, config: AppConfig): VariantPayload {
  const img = persistDataUrlImage(payload.card.img, {
    dataDir: config.dataDir,
    publicAppUrl: config.publicAppUrl,
  });
  return Object.assign({}, payload, { card: Object.assign({}, payload.card, { img: img ?? payload.card.img }) });
}

function fromRow(row: InventoryRow): InventoryItem {
  let payload: VariantPayload;
  try {
    payload = JSON.parse(row.payload) as VariantPayload;
  } catch {
    payload = {
      kind: "silouttes-variant",
      version: 1,
      exported: row.created_at,
      card: {},
      variant: { objects: [] },
    };
  }
  return {
    id: row.id,
    ownerId: row.owner_id,
    status: row.status,
    payload: payload,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
  };
}

export function serializeItem(
  item: InventoryItem,
  extra?: { owner?: { id: string; name: string | null } },
) {
  return {
    id: item.id,
    ownerId: item.ownerId,
    status: item.status,
    public: isLiveStatus(item.status),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    publishedAt: item.publishedAt,
    kind: item.payload.kind,
    version: item.payload.version,
    exported: item.payload.exported,
    card: item.payload.card,
    variant: item.payload.variant,
    payload: item.payload,
    ...(extra && extra.owner ? { owner: extra.owner } : {}),
  };
}

function colsFromPayload(payload: VariantPayload, status: string, publishedAt: string | null) {
  const c = payload.card;
  const v = payload.variant;
  return [
    status,
    c.id ?? null,
    c.name ?? null,
    c.set ?? null,
    c.num ?? null,
    c.img ?? null,
    v.id ?? null,
    v.name ?? null,
    v.author ?? null,
    v.notes ?? null,
    v.cuts == null ? null : typeof v.cuts === "string" ? v.cuts : JSON.stringify(v.cuts),
    boolish(v.approved),
    boolish(v.forSale),
    typeof v.priceUSD === "number" ? v.priceUSD : null,
    v.createdAt ?? null,
    JSON.stringify(v.objects ?? []),
    JSON.stringify(payload),
    publishedAt,
  ];
}

const INSERT_SQL =
  "INSERT INTO inventory (" +
  "id, owner_id, status, card_id, card_name, card_set, card_num, card_img, " +
  "variant_id, variant_name, variant_author, variant_notes, variant_cuts, " +
  "variant_approved, variant_for_sale, variant_price_usd, variant_created_at, " +
  "variant_objects, payload, created_at, updated_at, published_at" +
  ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

export async function insertItem(
  db: Db,
  ownerId: string,
  payload: VariantPayload,
  status: Status,
): Promise<InventoryItem> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const publishedAt = isLiveStatus(status) ? now : null;
  const cols = colsFromPayload(payload, status, publishedAt);
  await db.run(INSERT_SQL, [id, ownerId].concat(cols.slice(0, 17), [now, now, publishedAt]));
  return {
    id: id,
    ownerId: ownerId,
    status: status,
    payload: payload,
    createdAt: now,
    updatedAt: now,
    publishedAt: publishedAt,
  };
}

export async function getItem(db: Db, id: string): Promise<InventoryItem | undefined> {
  const row = await db.get<InventoryRow>(
    "SELECT id, owner_id, status, payload, created_at, updated_at, published_at FROM inventory WHERE id = ?",
    [id],
  );
  return row ? fromRow(row) : undefined;
}

export async function listByOwner(db: Db, ownerId: string): Promise<InventoryItem[]> {
  const rows = await db.all<InventoryRow>(
    "SELECT id, owner_id, status, payload, created_at, updated_at, published_at FROM inventory WHERE owner_id = ? ORDER BY created_at DESC",
    [ownerId],
  );
  return rows.map(fromRow);
}

export async function listLive(db: Db): Promise<InventoryItem[]> {
  const rows = await db.all<InventoryRow>(
    "SELECT id, owner_id, status, payload, created_at, updated_at, published_at FROM inventory WHERE status IN ('LIVE', 'LIVE to buyers') ORDER BY published_at DESC, created_at DESC",
  );
  return rows.map(fromRow);
}

const UPDATE_SQL =
  "UPDATE inventory SET status = ?, card_id = ?, card_name = ?, card_set = ?, card_num = ?, card_img = ?, " +
  "variant_id = ?, variant_name = ?, variant_author = ?, variant_notes = ?, variant_cuts = ?, " +
  "variant_approved = ?, variant_for_sale = ?, variant_price_usd = ?, variant_created_at = ?, " +
  "variant_objects = ?, payload = ?, updated_at = ?, published_at = ? WHERE id = ?";

export async function updateItem(
  db: Db,
  item: InventoryItem,
  next: { payload: VariantPayload; status: string },
): Promise<InventoryItem> {
  const now = new Date().toISOString();
  const live = isLiveStatus(next.status);
  const publishedAt = live ? item.publishedAt || now : null;
  const cols = colsFromPayload(next.payload, next.status, publishedAt);
  await db.run(UPDATE_SQL, cols.slice(0, 17).concat([now, publishedAt, item.id]));
  return {
    id: item.id,
    ownerId: item.ownerId,
    status: next.status,
    payload: next.payload,
    createdAt: item.createdAt,
    updatedAt: now,
    publishedAt: publishedAt,
  };
}

export async function deleteItem(db: Db, id: string): Promise<void> {
  await db.run("DELETE FROM inventory WHERE id = ?", [id]);
}

function canPublish(user: User): boolean {
  return user.role === "agent" || user.role === "publisher" || user.role === "member";
}

function canMutate(user: User, item: InventoryItem): boolean {
  if (item.ownerId === user.id) return true;
  if (user.role === "agent") return true;
  return false;
}

export function inventoryRouter(db: Db, config: AppConfig): Router {
  const r = makeRouter();

  r.get("/", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const items = await listByOwner(db, req.user.id);
    res.json({ items: items.map((i) => serializeItem(i)) });
  });

  r.get("/:id", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const item = await getItem(db, req.params.id);
    if (!item) return res.status(404).json({ error: "not found" });
    if (item.ownerId !== req.user.id && req.user.role !== "agent") {
      return res.status(404).json({ error: "not found" });
    }
    res.json(serializeItem(item));
  });

  r.post("/", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const payload = parseVariantPayload(req.body);
    if (!payload) {
      return res.status(400).json({ error: "expected silouttes-variant payload with card and variant" });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const status = normalizeStatus(body.status) || STATUS_DEFAULT;
    const stored = await insertItem(db, req.user.id, rewriteArt(payload, config), status);
    res.status(201).json(serializeItem(stored));
  });

  r.patch("/:id", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const item = await getItem(db, req.params.id);
    if (!item) return res.status(404).json({ error: "not found" });
    if (!canMutate(req.user, item)) return res.status(403).json({ error: "forbidden" });
    const body = (req.body || {}) as Record<string, unknown>;
    let payload = item.payload;
    if (body.card || body.variant || body.kind === "silouttes-variant" || body.payload) {
      const parsed = parseVariantPayload({
        ...item.payload,
        ...(typeof body.payload === "object" && body.payload ? body.payload : body),
        card: body.card ?? ((body.payload as VariantPayload | undefined) && (body.payload as VariantPayload).card) ?? item.payload.card,
        variant: Object.assign(
          {},
          item.payload.variant,
          ((body.payload as VariantPayload | undefined) && (body.payload as VariantPayload).variant) || {},
          (body.variant as object) || {},
        ),
      });
      if (!parsed) return res.status(400).json({ error: "invalid payload" });
      payload = rewriteArt(parsed, config);
    }
    const status = body.status != null ? normalizeStatus(body.status) : (item.status as Status);
    if (body.status != null && !status) return res.status(400).json({ error: "invalid status" });
    const updated = await updateItem(db, item, { payload: payload, status: status || item.status });
    res.json(serializeItem(updated));
  });

  r.post("/:id/publish", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const item = await getItem(db, req.params.id);
    if (!item) return res.status(404).json({ error: "not found" });
    if (!canMutate(req.user, item) || !canPublish(req.user)) {
      return res.status(403).json({ error: "forbidden" });
    }
    const updated = await updateItem(db, item, { payload: item.payload, status: STATUS_LIVE });
    res.json(serializeItem(updated));
  });

  r.post("/:id/unpublish", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const item = await getItem(db, req.params.id);
    if (!item) return res.status(404).json({ error: "not found" });
    if (!canMutate(req.user, item)) return res.status(403).json({ error: "forbidden" });
    const updated = await updateItem(db, item, { payload: item.payload, status: "Holding" });
    res.json(serializeItem(updated));
  });

  r.delete("/:id", async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    const item = await getItem(db, req.params.id);
    if (!item) return res.status(404).json({ error: "not found" });
    if (item.ownerId !== req.user.id) return res.status(403).json({ error: "owner only" });
    await deleteItem(db, item.id);
    res.status(204).end();
  });

  return r;
}

export function libraryRouter(db: Db): Router {
  const r = makeRouter();

  r.get("/", async (_req: Request, res: Response) => {
    const items = await listLive(db);
    res.json({
      items: items.map((i) =>
        serializeItem(i, { owner: { id: i.ownerId, name: i.payload.variant.author ?? null } }),
      ),
    });
  });

  r.get("/:id", async (req: Request, res: Response) => {
    const item = await getItem(db, req.params.id);
    if (!item || !isLiveStatus(item.status)) return res.status(404).json({ error: "not found" });
    res.json(
      serializeItem(item, { owner: { id: item.ownerId, name: item.payload.variant.author ?? null } }),
    );
  });

  return r;
}
