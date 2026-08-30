import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppConfig } from "./types.js";

const DEFAULT_ORIGINS = [
  "https://gamemasters.live",
  "https://highscores.live",
  "https://masterledgerlive.github.io",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:8787",
];

const here = path.dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = path.resolve(here, "..");

export function parseCorsOrigins(extra?: string): string[] {
  const set = new Set(DEFAULT_ORIGINS);
  if (extra) {
    for (const part of extra.split(",")) {
      const o = part.trim();
      if (o) set.add(o.replace(/\/$/, ""));
    }
  }
  return [...set];
}

export function isDevAuthEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "production") return false;
  if (env.DEV_AUTH === "0" || env.DEV_AUTH === "false") return false;
  return true;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || "development";
  const publicAppUrl = (env.PUBLIC_APP_URL || "http://localhost:8787").replace(/\/$/, "");
  return {
    nodeEnv,
    port: Number(env.PORT || 8787) || 8787,
    authSecret: env.AUTH_SECRET || "dev-insecure-auth-secret-change-me",
    agentApiKey: env.AGENT_API_KEY || "",
    publicAppUrl,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    googleClientId: env.GOOGLE_CLIENT_ID || "",
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || "",
    resendApiKey: env.RESEND_API_KEY || "",
    authFromEmail: env.AUTH_FROM_EMAIL || "Silouttes <onboarding@resend.dev>",
    dataDir: path.resolve(env.DATA_DIR || path.join(PACKAGE_ROOT, "data")),
    sessionCookieName: env.SESSION_COOKIE || "silouttes_session",
    devAuth: isDevAuthEnabled(env),
    testLoginEmail: env.TEST_LOGIN_EMAIL || "",
    databaseUrl: env.DATABASE_URL || "",
  };
}

export function usesPostgres(databaseUrl: string): boolean {
  return /^(postgres(ql)?:\/\/)/i.test(databaseUrl);
}
