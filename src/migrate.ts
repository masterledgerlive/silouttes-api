import fs from "node:fs";
import path from "node:path";
import { PACKAGE_ROOT } from "./config.js";
import type { Db } from "./db.js";

export async function migrate(db: Db, migrationsDir = path.join(PACKAGE_ROOT, "migrations")): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const applied = await db.get<{ id: string }>("SELECT id FROM schema_migrations WHERE id = ?", [file]);
    if (applied) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await db.exec(sql);
    await db.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", [
      file,
      new Date().toISOString(),
    ]);
  }
}
