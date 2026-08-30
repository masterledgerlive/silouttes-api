import crypto from "node:crypto";
import type { CookieOptions, NextFunction, Request, Response, Router } from "express";
import { Router as makeRouter } from "express";
import type { AppConfig } from "./types.js";
import type { Db } from "./db.js";
import {
  consumeMagicLink,
  createMagicLink,
  createSession,
  createUser,
  deleteSession,
  ensureAgentUser,
  getSessionUser,
  getUserByEmail,
  publicUser,
  upsertUserFromIdentity,
} from "./users.js";

declare global {
  namespace Express {
    interface Request {
      user?: import("./types.js").User;
      sessionId?: string;
      authVia?: "session" | "agent-key";
    }
  }
}

function cookieOpts(config: AppConfig): CookieOptions {
  const https = config.publicAppUrl.startsWith("https://");
  const production = config.nodeEnv === "production";
  return {
    httpOnly: true,
    path: "/",
    sameSite: https || production ? "none" : "lax",
    secure: https || production,
    maxAge: 1000 * 60 * 60 * 24 * 30,
  };
}

function signState(secret: string, nonce: string): string {
  const mac = crypto.createHmac("sha256", secret).update(nonce).digest("hex");
  return nonce + "." + mac;
}

function verifyState(secret: string, state: string | undefined): boolean {
  if (!state || !state.includes(".")) return false;
  const nonce = state.slice(0, state.lastIndexOf("."));
  const expected = signState(secret, nonce);
  try {
    return crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function attachAuth(db: Db, config: AppConfig) {
  return async function authMiddleware(req: Request, _res: Response, next: NextFunction) {
    try {
      const header = req.headers.authorization;
      const bearer = header && header.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (bearer && config.agentApiKey && bearer === config.agentApiKey) {
        req.user = await ensureAgentUser(db);
        req.authVia = "agent-key";
        return next();
      }
      const sessionId = bearer || (req.cookies && req.cookies[config.sessionCookieName]);
      if (sessionId) {
        const user = await getSessionUser(db, sessionId);
        if (user) {
          req.user = user;
          req.sessionId = sessionId;
          req.authVia = "session";
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: "unauthorized" });
  next();
}

async function issueSession(db: Db, config: AppConfig, res: Response, userId: string) {
  const session = await createSession(db, userId);
  res.cookie(config.sessionCookieName, session.id, cookieOpts(config));
  return session;
}

async function sendMagicEmail(config: AppConfig, to: string, url: string): Promise<void> {
  if (!config.resendApiKey) {
    console.log("[silouttes-api] magic link for " + to + ": " + url);
    return;
  }
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + config.resendApiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: config.authFromEmail,
      to: to,
      subject: "Sign in to Silouttes",
      html: "<p>Sign in to Silouttes:</p><p><a href=\"" + url + "\">" + url + "</a></p><p>This link expires in 15 minutes.</p>",
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error("Resend failed: " + resp.status + " " + text);
  }
}

export function authRouter(db: Db, config: AppConfig): Router {
  const r = makeRouter();

  r.get("/session", (req, res) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    res.json({ user: publicUser(req.user), authVia: req.authVia });
  });

  r.post("/logout", async (req, res) => {
    if (req.sessionId) await deleteSession(db, req.sessionId);
    res.clearCookie(config.sessionCookieName, cookieOpts(config));
    res.json({ ok: true });
  });

  r.get("/logout", async (req, res) => {
    if (req.sessionId) await deleteSession(db, req.sessionId);
    res.clearCookie(config.sessionCookieName, cookieOpts(config));
    if (req.accepts("html")) return res.redirect(config.publicAppUrl);
    res.json({ ok: true });
  });

  r.post("/dev-login", async (req, res) => {
    if (!config.devAuth) return res.status(404).json({ error: "not found" });
    const body = (req.body || {}) as Record<string, unknown>;
    const emailRaw =
      (typeof body.email === "string" && body.email) ||
      (typeof req.query.email === "string" && req.query.email) ||
      config.testLoginEmail;
    if (!emailRaw) {
      return res.status(400).json({ error: "email required (or set TEST_LOGIN_EMAIL)" });
    }
    const email = String(emailRaw).toLowerCase();
    const name = typeof body.name === "string" ? body.name : email.split("@")[0];
    let user = await getUserByEmail(db, email);
    if (!user) user = await createUser(db, { email: email, name: name, role: "member" });
    const session = await issueSession(db, config, res, user.id);
    res.json({ user: publicUser(user), token: session.id });
  });

  r.post("/magic-link", async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || !email.includes("@")) return res.status(400).json({ error: "valid email required" });
    const created = await createMagicLink(db, email);
    const url = config.publicAppUrl + "/auth/magic-link/callback?token=" + created.token;
    try {
      await sendMagicEmail(config, email, url);
    } catch (err) {
      if (!config.devAuth) {
        console.error(err);
        return res.status(502).json({ error: "failed to send email" });
      }
      console.warn("[silouttes-api] email send failed; returning link in dev", err);
    }
    const payload: Record<string, unknown> = { ok: true };
    if (config.devAuth) {
      payload.token = created.token;
      payload.url = url;
    }
    res.json(payload);
  });

  r.get("/magic-link/callback", async (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const email = token ? await consumeMagicLink(db, token) : undefined;
    if (!email) return res.status(400).json({ error: "invalid or expired link" });
    const user = await upsertUserFromIdentity(db, { email: email });
    const session = await issueSession(db, config, res, user.id);
    if (req.accepts("html") && !(req.headers.accept && req.headers.accept.includes("application/json"))) {
      return res.redirect(302, config.publicAppUrl + "/demo.html");
    }
    res.json({ user: publicUser(user), token: session.id });
  });

  r.get("/google", (req, res) => {
    if (!config.googleClientId) {
      return res.status(501).json({ error: "GOOGLE_CLIENT_ID is not configured" });
    }
    const nonce = crypto.randomBytes(16).toString("hex");
    const state = signState(config.authSecret, nonce);
    res.cookie("silouttes_oauth_state", state, Object.assign({}, cookieOpts(config), { maxAge: 10 * 60 * 1000, httpOnly: true }));
    const redirectUri = config.publicAppUrl + "/auth/google/callback";
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", config.googleClientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile");
    url.searchParams.set("state", state);
    url.searchParams.set("prompt", "select_account");
    const next = typeof req.query.next === "string" ? req.query.next : "";
    if (next) {
      res.cookie("silouttes_oauth_next", next, Object.assign({}, cookieOpts(config), { maxAge: 10 * 60 * 1000 }));
    }
    res.redirect(url.toString());
  });

  r.get("/google/callback", async (req, res) => {
    if (!config.googleClientId || !config.googleClientSecret) {
      return res.status(501).json({ error: "Google OAuth is not configured" });
    }
    const q = req.query as Record<string, string | undefined>;
    const code = q.code;
    const state = q.state;
    const cookieState = req.cookies && req.cookies.silouttes_oauth_state;
    if (!code || !verifyState(config.authSecret, state) || state !== cookieState) {
      return res.status(400).json({ error: "invalid oauth state" });
    }
    const redirectUri = config.publicAppUrl + "/auth/google/callback";
    const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenResp.ok) {
      const text = await tokenResp.text();
      console.error("google token error", text);
      return res.status(401).json({ error: "google token exchange failed" });
    }
    const tokens = (await tokenResp.json()) as { access_token?: string };
    if (!tokens.access_token) return res.status(401).json({ error: "google token missing" });
    const profileResp = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: "Bearer " + tokens.access_token },
    });
    if (!profileResp.ok) return res.status(401).json({ error: "google profile failed" });
    const profile = (await profileResp.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      picture?: string;
    };
    if (!profile.email) return res.status(401).json({ error: "google account has no email" });
    const user = await upsertUserFromIdentity(db, {
      email: profile.email,
      name: profile.name,
      image: profile.picture,
      googleId: profile.sub,
    });
    await issueSession(db, config, res, user.id);
    res.clearCookie("silouttes_oauth_state", cookieOpts(config));
    const next = (req.cookies && req.cookies.silouttes_oauth_next) || config.publicAppUrl + "/demo.html";
    res.clearCookie("silouttes_oauth_next", cookieOpts(config));
    res.redirect(302, next);
  });

  return r;
}
