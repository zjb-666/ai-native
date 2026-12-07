import pg from "pg";
import nodemailer from "nodemailer";
import { connect, StringCodec } from "nats";
import { createClient } from "redis";
import { loadEnv } from "@nativeoffice/config";

const sc = StringCodec();

type PushPayload = {
  userIds?: string[];
  title: string;
  body: string;
  kind: string;
};

async function sendFcmLegacy(
  serverKey: string,
  deviceToken: string,
  title: string,
  body: string,
): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch("https://fcm.googleapis.com/fcm/send", {
    method: "POST",
    headers: {
      Authorization: `key=${serverKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      to: deviceToken,
      notification: { title, body },
    }),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

async function main() {
  const env = loadEnv(process.env);
  const fcmServerKey = process.env.FCM_SERVER_KEY;
  const apnsConfigured = Boolean(
    process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID && process.env.APNS_PRIVATE_KEY,
  );

  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  const nc = await connect({ servers: env.NATS_URL });
  const redis = createClient({ url: env.REDIS_URL });
  await redis.connect();

  const transporter = nodemailer.createTransport({
    host: env.SMTP_HOST ?? "localhost",
    port: env.SMTP_PORT ?? 1025,
    secure: false,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });

  const pushSub = nc.subscribe("no.notify.push");
  (async () => {
    for await (const msg of pushSub) {
      const payload = JSON.parse(sc.decode(msg.data)) as PushPayload;
      for (const userId of payload.userIds ?? []) {
        const endpointsRes = await pool.query<{ platform: string; token: string }>(
          `select platform, token from notification_endpoints where user_id = $1`,
          [userId],
        );
        const endpoints = endpointsRes.rows;

        if (endpoints.length === 0) {
          await pool.query(
            `insert into notification_log (id, tenant_id, user_id, channel, title, body, status, created_at, updated_at)
             values (gen_random_uuid(), $1, $2, 'push', $3, $4, 'queued', now(), now())`,
            [env.DEFAULT_TENANT_ID, userId, payload.title, payload.body],
          );
          await redis.publish(`notify:${userId}`, JSON.stringify(payload));
          continue;
        }

        for (const ep of endpoints) {
          const channel = ep.platform;
          if (ep.platform === "web" || ep.platform === "desktop") {
            await redis.publish(`notify:${userId}`, JSON.stringify(payload));
            await pool.query(
              `insert into notification_log (id, tenant_id, user_id, channel, title, body, status, created_at, updated_at)
               values (gen_random_uuid(), $1, $2, $3, $4, $5, 'delivered', now(), now())`,
              [env.DEFAULT_TENANT_ID, userId, channel, payload.title, payload.body],
            );
            continue;
          }

          if (ep.platform === "fcm") {
            if (!fcmServerKey) {
              const preview = JSON.stringify({
                to: `${ep.token.slice(0, 12)}…`,
                notification: { title: payload.title, body: payload.body },
                mode: "simulated",
              });
              await pool.query(
                `insert into notification_log (id, tenant_id, user_id, channel, title, body, status, created_at, updated_at)
                 values (gen_random_uuid(), $1, $2, 'fcm', $3, $4, 'simulated', now(), now())`,
                [env.DEFAULT_TENANT_ID, userId, payload.title, preview],
              );
              continue;
            }
            try {
              const result = await sendFcmLegacy(fcmServerKey, ep.token, payload.title, payload.body);
              const status = result.ok ? "sent" : "failed";
              const logBody = result.ok ? payload.body : `${payload.body}\n[FCM ${result.status}] ${result.text}`;
              await pool.query(
                `insert into notification_log (id, tenant_id, user_id, channel, title, body, status, created_at, updated_at)
                 values (gen_random_uuid(), $1, $2, 'fcm', $3, $4, $5, now(), now())`,
                [env.DEFAULT_TENANT_ID, userId, payload.title, logBody, status],
              );
            } catch (err) {
              await pool.query(
                `insert into notification_log (id, tenant_id, user_id, channel, title, body, status, created_at, updated_at)
                 values (gen_random_uuid(), $1, $2, 'fcm', $3, $4, 'failed', now(), now())`,
                [env.DEFAULT_TENANT_ID, userId, payload.title, String(err)],
              );
            }
            continue;
          }

          if (ep.platform === "apns") {
            const preview = JSON.stringify({
              to: `${ep.token.slice(0, 12)}…`,
              aps: { alert: { title: payload.title, body: payload.body } },
              mode: apnsConfigured ? "configured_http_todo" : "simulated",
            });
            const status = apnsConfigured ? "queued" : "simulated";
            await pool.query(
              `insert into notification_log (id, tenant_id, user_id, channel, title, body, status, created_at, updated_at)
               values (gen_random_uuid(), $1, $2, 'apns', $3, $4, $5, now(), now())`,
              [env.DEFAULT_TENANT_ID, userId, payload.title, preview, status],
            );
          }
        }
      }
    }
  })().catch(console.error);

  setInterval(async () => {
    // expire approvals
    const expired = await pool.query(
      `update approvals set status='expired', updated_at=now()
       where status='pending' and expires_at <= now()
       returning id, run_id, agent_id, tenant_id`,
    );
    for (const row of expired.rows) {
      nc.publish(
        "no.approval.decided",
        sc.encode(JSON.stringify({ approvalId: row.id, decision: "expired" })),
      );
    }

    // expire outbox
    await pool.query(
      `update agent_outbox set status='failed', updated_at=now()
       where status in ('pending','queued_offline') and expires_at <= now()`,
    );

    // redeliver pending/offline outbox for online bots (NATS may have been missed)
    const pending = await pool.query<{
      id: string;
      bot_id: string;
      payload: unknown;
      online: boolean;
    }>(
      `select o.id, o.bot_id, o.payload, coalesce(a.online, false) as online
       from agent_outbox o
       left join agents a on a.bot_id = o.bot_id
       where o.status in ('pending','queued_offline')
         and o.expires_at > now()
         and o.created_at < now() - interval '3 seconds'
       order by o.created_at asc
       limit 40`,
    );
    for (const row of pending.rows) {
      if (!row.online) continue;
      nc.publish(
        "no.message.route",
        sc.encode(JSON.stringify({ botId: row.bot_id, online: true, envelope: row.payload })),
      );
      await pool.query(
        `update agent_outbox set attempts = attempts + 1, status = 'pending', updated_at = now() where id = $1`,
        [row.id],
      );
    }

    // send emails
    const mails = await pool.query(
      `select id, to_email, subject, body from email_outbox where status='queued' order by created_at asc limit 20`,
    );
    for (const mail of mails.rows) {
      try {
        await transporter.sendMail({
          from: env.SMTP_FROM,
          to: mail.to_email,
          subject: mail.subject,
          text: mail.body,
        });
        await pool.query(`update email_outbox set status='sent', updated_at=now() where id=$1`, [mail.id]);
      } catch (err) {
        await pool.query(
          `update email_outbox set attempts=attempts+1, status=case when attempts>=4 then 'failed' else 'queued' end, updated_at=now() where id=$1`,
          [mail.id],
        );
        console.error("mail failed", err);
      }
    }
  }, 15_000);

  console.log("worker-jobs running");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});