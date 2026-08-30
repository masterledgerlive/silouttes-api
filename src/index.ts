import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.js";
import { openDb } from "./db.js";
import { migrate } from "./migrate.js";
import { createApp } from "./app.js";

const config = loadConfig();
fs.mkdirSync(path.join(config.dataDir, "art"), { recursive: true });

const sqlitePath = path.join(config.dataDir, "silouttes.sqlite");
const db = await openDb({
  databaseUrl: config.databaseUrl,
  sqlitePath,
});
await migrate(db);

const app = createApp(db, config);
const server = app.listen(config.port, "0.0.0.0", () => {
  console.log(
    `[silouttes-api] listening on :${config.port} db=${db.kind} public=${config.publicAppUrl} (not a WebRTC relay)`,
  );
});

async function shutdown() {
  server.close();
  await db.close();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
