import path from "node:path";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import type { AppConfig } from "./types.js";
import type { Db } from "./db.js";
import { attachAuth, authRouter } from "./auth.js";
import { inventoryRouter, libraryRouter } from "./inventory.js";
import { publicUser } from "./users.js";
import { PACKAGE_ROOT } from "./config.js";

export function createApp(db: Db, config: AppConfig): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  const allowed = new Set(config.corsOrigins);

  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        if (allowed.has(origin)) return cb(null, origin);
        return cb(null, false);
      },
      credentials: true,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "Cookie"],
      maxAge: 86400,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: "16mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use(attachAuth(db, config));

  app.use("/art", express.static(path.join(config.dataDir, "art"), { fallthrough: true, maxAge: "7d" }));
  app.use("/demo", express.static(path.join(PACKAGE_ROOT, "public")));
  app.use(express.static(path.join(PACKAGE_ROOT, "public")));

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "silouttes-api",
      version: "1.0.0",
      db: db.kind,
      relay: false,
    });
  });

  app.get("/me", (req, res) => {
    if (!req.user) return res.status(401).json({ error: "unauthorized" });
    res.json({ user: publicUser(req.user), authVia: req.authVia });
  });

  app.use("/auth", authRouter(db, config));
  app.use("/library", libraryRouter(db));
  app.use("/inventory", inventoryRouter(db, config));

  app.use((_req, res) => {
    res.status(404).json({ error: "not found" });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "internal error" });
  });

  return app;
}
