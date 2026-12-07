import pg from "pg";
const url = process.env.DATABASE_URL || "postgres://nativeoffice:nativeoffice@127.0.0.1:55432/nativeoffice";
const c = new pg.Client({ connectionString: url });
await c.connect();
const t = await c.query("select tablename from pg_tables where schemaname='public' order by 1");
console.log("tables", t.rows.map((r) => r.tablename));
try {
  const m = await c.query("select id, hash, created_at from drizzle.__drizzle_migrations");
  console.log("migrations", m.rows);
} catch (e) {
  console.log("migrations err", e.message);
}
try {
  const tenants = await c.query("select * from tenants limit 5");
  console.log("tenants", tenants.rows);
} catch (e) {
  console.log("tenants err", e.message);
}
await c.end();
