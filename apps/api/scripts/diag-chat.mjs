import pg from "pg";
const c = new pg.Client({
  connectionString: process.env.DATABASE_URL || "postgres://nativeoffice:nativeoffice@127.0.0.1:55432/nativeoffice",
});
await c.connect();
console.log(
  JSON.stringify(
    {
      agents: (await c.query("select name, online, bot_id from agents")).rows,
      outbox: (await c.query("select status, bot_id, run_id from agent_outbox order by created_at desc limit 10")).rows,
      modes: (await c.query("select conversation_id, mode from agent_reply_modes order by created_at desc limit 5")).rows,
      msgs: (
        await c.query(
          "select left(coalesce(text,''), 60) as t, sender_agent_id is not null as from_agent, conversation_id from messages order by created_at desc limit 10",
        )
      ).rows,
      runs: (await c.query("select id, status from agent_runs order by created_at desc limit 5")).rows,
    },
    null,
    2,
  ),
);
await c.end();
