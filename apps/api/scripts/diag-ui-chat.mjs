import pg from "pg";
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || "postgres://nativeoffice:nativeoffice@127.0.0.1:55432/nativeoffice",
});
const cid = "0b67030a-511c-4ec7-93f9-99da014f388a";
const botId = "bot_Sj210qJL6QuxNMKI";
const msgs = await pool.query(
  `select left(coalesce(text,''),120) as text, sender_user_id is not null as from_user, sender_agent_id is not null as from_agent, created_at
   from messages where conversation_id=$1 order by created_at`,
  [cid],
);
console.log("messages", msgs.rows);
const a = await pool.query(`select id, name, online, last_seen_at from agents where bot_id=$1`, [botId]);
console.log("agent", a.rows);
const o = await pool.query(`select status, run_id, attempts, created_at from agent_outbox where conversation_id=$1`, [cid]);
console.log("outbox", o.rows);
const runs = await pool.query(
  `select id, status, left(coalesce(streaming_body,''),80) as body from agent_runs where conversation_id=$1`,
  [cid],
);
console.log("runs", runs.rows);
await pool.end();
