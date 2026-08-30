import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { parseCorsOrigins } from "../src/config.js";
import { openSqlite } from "../src/db.js";
import { migrate } from "../src/migrate.js";
import type { AppConfig } from "../src/types.js";
import type { Db } from "../src/db.js";

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const AGENT_KEY = "test-agent-key-abc";

function sampleVariant(name?: string) {
  const label = name || "Hero cut";
  return {
    kind: "silouttes-variant" as const,
    version: 1 as const,
    exported: "2026-08-29T18:00:00.000Z",
    card: { id: "card-charizard", name: "Charizard", set: "Base", num: "4", img: PIXEL },
    variant: {
      id: "var-1",
      name: label,
      author: "Game",
      notes: "front window",
      cuts: 3,
      approved: true,
      forSale: false,
      priceUSD: 40,
      createdAt: "2026-08-29T18:00:00.000Z",
      objects: [{ id: "o1", type: "rect", x: 0, y: 0, w: 10, h: 10 }],
    },
  };
}

let db: Db;
let server: Server;
let base: string;
let dataDir: string;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "silouttes-"));
  db = await openSqlite(":memory:");
  await migrate(db);
  const config: AppConfig = {
    nodeEnv: "test",
    port: 0,
    authSecret: "test-secret-32-chars-minimum-value!!",
    agentApiKey: AGENT_KEY,
    publicAppUrl: "http://127.0.0.1:8787",
    corsOrigins: parseCorsOrigins(),
    googleClientId: "",
    googleClientSecret: "",
    resendApiKey: "",
    authFromEmail: "Silouttes <onboarding@resend.dev>",
    dataDir: dataDir,
    sessionCookieName: "silouttes_session",
    devAuth: true,
    testLoginEmail: "tester@localhost",
    databaseUrl: "",
  };
  const app = createApp(db, config);
  server = createServer(app);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address() as AddressInfo;
  base = "http://127.0.0.1:" + addr.port;
});

after(async () => {
  server.close();
  await db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function api(
  pathname: string,
  opts: {
    method?: string;
    token?: string;
    json?: unknown;
    origin?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = Object.assign({}, opts.headers || {});
  if (opts.json !== undefined) headers["content-type"] = "application/json";
  if (opts.token) headers.authorization = "Bearer " + opts.token;
  if (opts.origin) headers.origin = opts.origin;
  const res = await fetch(base + pathname, {
    method: opts.method || (opts.json !== undefined ? "POST" : "GET"),
    headers: headers,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* keep text */
  }
  return { status: res.status, body: body, headers: res.headers };
}

async function login(email: string) {
  const result = await api("/auth/dev-login", { json: { email: email } });
  assert.equal(result.status, 200);
  const b = result.body as { token: string; user: { id: string; email: string; role: string } };
  assert.ok(b.token);
  return b;
}

test("GET /health", async () => {
  const result = await api("/health");
  assert.equal(result.status, 200);
  const b = result.body as { ok: boolean; service: string; relay: boolean; db: string };
  assert.equal(b.ok, true);
  assert.equal(b.service, "silouttes-api");
  assert.equal(b.relay, false);
  assert.equal(b.db, "sqlite");
});

test("CORS header present for allowed origin", async () => {
  const result = await api("/health", { origin: "http://localhost:5173" });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("access-control-allow-origin"), "http://localhost:5173");
  assert.equal(result.headers.get("access-control-allow-credentials"), "true");
});

test("CORS preflight for GitHub Pages origin", async () => {
  const result = await api("/inventory", {
    method: "OPTIONS",
    origin: "https://masterledgerlive.github.io",
    headers: {
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type",
    },
  });
  assert.ok(result.status === 204 || result.status === 200);
  assert.equal(result.headers.get("access-control-allow-origin"), "https://masterledgerlive.github.io");
});

test("agent key create + publish; library hides non-LIVE", async () => {
  const created = await api("/inventory", { token: AGENT_KEY, json: sampleVariant("Agent cut") });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const item = created.body as {
    id: string;
    status: string;
    public: boolean;
    card: { img: string };
    variant: { name: string };
  };
  assert.equal(item.status, "Unsorted");
  assert.equal(item.public, false);
  assert.equal(item.variant.name, "Agent cut");
  assert.ok(item.card.img.startsWith("http"), item.card.img);
  assert.ok(!item.card.img.startsWith("data:"));

  const hidden = await api("/library");
  assert.equal(hidden.status, 200);
  const before = hidden.body as { items: { id: string }[] };
  assert.equal(
    before.items.some((i) => i.id === item.id),
    false,
  );

  const byId = await api("/library/" + item.id);
  assert.equal(byId.status, 404);

  const pub = await api("/inventory/" + item.id + "/publish", { method: "POST", token: AGENT_KEY });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  const published = pub.body as { status: string; public: boolean };
  assert.ok(published.status === "LIVE" || published.status === "LIVE to buyers");
  assert.equal(published.public, true);

  const lib = await api("/library");
  assert.equal(lib.status, 200);
  const after = lib.body as { items: { id: string }[] };
  assert.equal(
    after.items.some((i) => i.id === item.id),
    true,
  );

  const detail = await api("/library/" + item.id);
  assert.equal(detail.status, 200);
  assert.equal((detail.body as { id: string }).id, item.id);

  const me = await api("/me", { token: AGENT_KEY });
  assert.equal(me.status, 200);
  const agent = me.body as { user: { role: string } };
  assert.equal(agent.user.role, "agent");
});

test("second user cannot read first user's private inventory", async () => {
  const a = await login("owner-a@example.com");
  const b = await login("owner-b@example.com");
  assert.notEqual(a.user.id, b.user.id);

  const created = await api("/inventory", { token: a.token, json: sampleVariant("Private cut") });
  assert.equal(created.status, 201);
  const item = created.body as { id: string; status: string };
  assert.equal(item.status, "Unsorted");

  const aList = await api("/inventory", { token: a.token });
  assert.equal(aList.status, 200);
  const aItems = (aList.body as { items: { id: string }[] }).items;
  assert.equal(
    aItems.some((i) => i.id === item.id),
    true,
  );

  const bList = await api("/inventory", { token: b.token });
  assert.equal(bList.status, 200);
  const bItems = (bList.body as { items: { id: string }[] }).items;
  assert.equal(
    bItems.some((i) => i.id === item.id),
    false,
  );

  const bGet = await api("/inventory/" + item.id, { token: b.token });
  assert.equal(bGet.status, 404);

  const bLib = await api("/library/" + item.id);
  assert.equal(bLib.status, 404);

  const bDel = await api("/inventory/" + item.id, { method: "DELETE", token: b.token });
  assert.ok(bDel.status === 403 || bDel.status === 404);

  const unauth = await api("/inventory");
  assert.equal(unauth.status, 401);
});

test("owner can unpublish and delete; magic-link works in dev", async () => {
  const user = await login("publisher@example.com");
  const created = await api("/inventory", { token: user.token, json: sampleVariant("Pub") });
  const id = (created.body as { id: string }).id;
  const pub = await api("/inventory/" + id + "/publish", { method: "POST", token: user.token });
  assert.equal(pub.status, 200);
  const unpub = await api("/inventory/" + id + "/unpublish", { method: "POST", token: user.token });
  assert.equal(unpub.status, 200);
  assert.equal((unpub.body as { public: boolean }).public, false);
  const hidden = await api("/library/" + id);
  assert.equal(hidden.status, 404);
  const del = await api("/inventory/" + id, { method: "DELETE", token: user.token });
  assert.equal(del.status, 204);

  const magic = await api("/auth/magic-link", { json: { email: "magic@example.com" } });
  assert.equal(magic.status, 200);
  const token = (magic.body as { token: string }).token;
  assert.ok(token);
  const consume = await api("/auth/magic-link/callback?token=" + token, {
    headers: { accept: "application/json" },
  });
  assert.equal(consume.status, 200, JSON.stringify(consume.body));
  assert.equal((consume.body as { user: { email: string } }).user.email, "magic@example.com");
});
