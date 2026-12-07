import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";

const root = path.resolve(process.env.LOCAL_FILE_ROOT ?? "e:/ai-native/tools/filestore");

export async function localPut(key: string, body: Buffer) {
  const full = path.join(root, key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, body);
  return full;
}

export async function localSignedUrl(key: string, expiresIn = 600) {
  const token = randomBytes(12).toString("hex");
  const exp = Date.now() + expiresIn * 1000;
  const sig = createHash("sha256").update(`${key}:${exp}:${token}`).digest("hex").slice(0, 16);
  // Served by API route /api/v1/local-files
  return `/api/v1/local-files?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
}

export async function localRead(key: string) {
  return fs.readFile(path.join(root, key));
}

export function localRoot() {
  return root;
}
