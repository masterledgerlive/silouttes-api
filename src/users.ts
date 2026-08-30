import crypto from "node:crypto";
import type { Db } from "./db.js";
import type { PublicUser, Role, User } from "./types.js";
import { ROLES } from "./types.js";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: string;
  google_id: string | null;
  created_at: string;
  updated_at: string;
};

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    image: row.image,
    role: (ROLES as readonly string[]).includes(row.role) ? (row.role as Role) : "member",
    googleId: row.google_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function publicUser(u: User): PublicUser {
  return { id: u.id, email: u.email, name: u.name, image: u.image, role: u.role };
}

export async function getUserById(db: Db, id: string): Promise<User | undefined> {
  const row = await db.get<UserRow>("SELECT * FROM users WHERE id = ?", [id]);
  return row ? toUser(row) : undefined;
}

export async function getUserByEmail(db: Db, email: string): Promise<User | undefined> {
  const row = await db.get<UserRow>("SELECT * FROM users WHERE email = ?", [email.toLowerCase()]);
  return row ? toUser(row) : undefined;
}

export async function getUserByGoogleId(db: Db, googleId: string): Promise<User | undefined> {
  const row = await db.get<UserRow>("SELECT * FROM users WHERE google_id = ?", [googleId]);
  return row ? toUser(row) : undefined;
}

export async function createUser(
  db: Db,
  input: { email: string; name?: string | null; image?: string | null; role?: Role; googleId?: string | null },
): Promise<User> {
  const now = new Date().toISOString();
  const user: User = {
    id: crypto.randomUUID(),
    email: input.email.toLowerCase(),
    name: input.name ?? null,
    image: input.image ?? null,
    role: input.role ?? "member",
    googleId: input.googleId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await db.run(
    `INSERT INTO users (id, email, name, image, role, google_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [user.id, user.email, user.name, user.image, user.role, user.googleId, user.createdAt, user.updatedAt],
  );
  return user;
}

export async function upsertUserFromIdentity(
  db: Db,
  input: { email: string; name?: string | null; image?: string | null; googleId?: string | null },
): Promise<User> {
  const email = input.email.toLowerCase();
  let user = input.googleId ? await getUserByGoogleId(db, input.googleId) : undefined;
  if (!user) user = await getUserByEmail(db, email);
  if (!user) {
    return createUser(db, { ...input, email });
  }
  const now = new Date().toISOString();
  const name = input.name ?? user.name;
  const image = input.image ?? user.image;
  const googleId = input.googleId ?? user.googleId;
  await db.run(
    `UPDATE users SET name = ?, image = ?, google_id = ?, updated_at = ? WHERE id = ?`,
    [name, image, googleId, now, user.id],
  );
  return { ...user, name, image, googleId, updatedAt: now };
}

export async function ensureAgentUser(db: Db): Promise<User> {
  const existing = await getUserByEmail(db, "agent@silouttes.internal");
  if (existing) {
    if (existing.role !== "agent") {
      const now = new Date().toISOString();
      await db.run(`UPDATE users SET role = ?, updated_at = ? WHERE id = ?`, ["agent", now, existing.id]);
      return { ...existing, role: "agent", updatedAt: now };
    }
    return existing;
  }
  const now = new Date().toISOString();
  const user: User = {
    id: "agent",
    email: "agent@silouttes.internal",
    name: "Agent",
    image: null,
    role: "agent",
    googleId: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.run(
    `INSERT INTO users (id, email, name, image, role, google_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [user.id, user.email, user.name, user.image, user.role, user.googleId, user.createdAt, user.updatedAt],
  );
  return user;
}

const SESSION_MS = 1000 * 60 * 60 * 24 * 30;

export async function createSession(db: Db, userId: string): Promise<{ id: string; expiresAt: string }> {
  const id = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_MS).toISOString();
  await db.run(`INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`, [
    id,
    userId,
    expiresAt,
    now.toISOString(),
  ]);
  return { id, expiresAt };
}

export async function getSessionUser(db: Db, sessionId: string): Promise<User | undefined> {
  const row = await db.get<{
    user_id: string;
    expires_at: string;
  }>("SELECT user_id, expires_at FROM sessions WHERE id = ?", [sessionId]);
  if (!row) return undefined;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.run("DELETE FROM sessions WHERE id = ?", [sessionId]);
    return undefined;
  }
  return getUserById(db, row.user_id);
}

export async function deleteSession(db: Db, sessionId: string): Promise<void> {
  await db.run("DELETE FROM sessions WHERE id = ?", [sessionId]);
}

export async function createMagicLink(db: Db, email: string): Promise<{ token: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  await db.run(
    `INSERT INTO magic_links (token, email, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)`,
    [token, email.toLowerCase(), expiresAt, now.toISOString()],
  );
  return { token, expiresAt };
}

export async function consumeMagicLink(db: Db, token: string): Promise<string | undefined> {
  const row = await db.get<{ email: string; expires_at: string; used: number | boolean }>(
    "SELECT email, expires_at, used FROM magic_links WHERE token = ?",
    [token],
  );
  if (!row) return undefined;
  if (row.used) return undefined;
  if (new Date(row.expires_at).getTime() <= Date.now()) return undefined;
  await db.run("UPDATE magic_links SET used = 1 WHERE token = ?", [token]);
  return row.email;
}
