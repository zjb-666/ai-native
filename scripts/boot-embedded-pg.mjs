#!/usr/bin/env node
import EmbeddedPostgres from "embedded-postgres";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PG_PORT || 55432);
const dataDir = path.join(__dirname, `../tools/pgdata-${port}`);
fs.mkdirSync(dataDir, { recursive: true });

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "nativeoffice",
  password: "nativeoffice",
  port,
  persistent: true,
});

try {
  await pg.initialise();
} catch (e) {
  console.warn("init note:", e.message || e);
}
await pg.start();
try {
  await pg.createDatabase("nativeoffice");
} catch {
  /* exists */
}
console.log(`embedded postgres up on ${port} user=nativeoffice db=nativeoffice`);
console.log(`DATABASE_URL=postgres://nativeoffice:nativeoffice@127.0.0.1:${port}/nativeoffice`);

process.on("SIGINT", async () => {
  await pg.stop();
  process.exit(0);
});
