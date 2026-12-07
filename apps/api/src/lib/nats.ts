import { connect, type NatsConnection, StringCodec, type JetStreamClient } from "nats";

const sc = StringCodec();

export async function connectNats(url: string) {
  const nc = await connect({ servers: url });
  let js: JetStreamClient | undefined;
  try {
    const jsm = await nc.jetstreamManager();
    const streams = await jsm.streams.list().next();
    void streams;
    try {
      await jsm.streams.info("NATIVEOFFICE");
    } catch {
      await jsm.streams.add({
        name: "NATIVEOFFICE",
        subjects: ["no.>"],
      });
    }
    js = nc.jetstream();
  } catch {
    // jetstream optional in tests
  }
  return { nc, js };
}

export async function publish(nc: NatsConnection, subject: string, payload: unknown) {
  nc.publish(subject, sc.encode(JSON.stringify(payload)));
}

export { sc };
