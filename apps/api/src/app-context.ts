import type { AppEnv } from "@nativeoffice/config";
import type { Db } from "./db/client.js";
import type { NatsConnection, JetStreamClient } from "nats";
import type { S3Client } from "@aws-sdk/client-s3";
import type { RedisClientType } from "redis";

export interface AppContext {
  env: AppEnv;
  db: Db;
  nc: NatsConnection;
  js?: JetStreamClient;
  s3: S3Client;
  redis: RedisClientType;
}
