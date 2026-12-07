import pg from "pg";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || "postgres://nativeoffice:nativeoffice@127.0.0.1:55432/nativeoffice",
});
const cid = process.argv[2];
if (!cid) {
  console.error("usage: node scripts/diag-outbox.mjs <conversationId>");
  process.exit(1);
}

const out = await pool.query(
  `select id, bot_id, run_id, status, attempts, created_at from agent_outbox where conversation_id=$1 order by created_at desc limit 10`,
  [cid],
);
console.log("outbox", out.rows);
const runs = await pool.query(
  `select id, agent_id, status, left(coalesce(streaming_body,''),120) as body, updated_at from agent_runs where conversation_id=$1 order by created_at desc limit 10`,
  [cid],
);
console.log("runs", runs.rows);
const modes = await pool.query(`select agent_id, mode from agent_reply_modes where conversation_id=$1`, [cid]);
console.log("modes", modes.rows);
const mem = await pool.query(
  `select user_id, agent_id, role from conversation_members where conversation_id=$1`,
  [cid],
);
console.log("members", mem.rows);
const agents = await pool.query(
  `select id, bot_id, online, last_seen_at from agents where id in (select agent_id from conversation_members where conversation_id=$1 and agent_id is not null)`,
  [cid],
);
console.log("agents", agents.rows);
await pool.end();
