import "dotenv/config";
import path from "node:path";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { migrate } from "./migrate.js";

const config = loadConfig();
const sqlitePath = path.join(config.dataDir, "silouttes.sqlite");
const db = await openDb({
  databaseUrl: config.databaseUrl,
  sqlitePath: config.databaseUrl ? undefined : sqlitePath,
});
await migrate(db);
console.log(`migrations applied (${db.kind})`);
await db.close();
