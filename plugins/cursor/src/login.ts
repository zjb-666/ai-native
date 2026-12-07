/**
 * One-shot browser login for Cursor SDK (writes ~/.cursor/sdk/auth.json).
 * Usage: node plugins/cursor/dist/login.js
 */
import { Cursor } from "@cursor/sdk";

const status = await Cursor.auth.status();
if (status.status === "logged-in") {
  console.log("already logged in", status.email ?? "", "expires", status.apiKeyExpiresAtMs ?? "");
  process.exit(0);
}

console.log("Opening browser for Cursor SDK login…");
const result = await Cursor.auth.login();
console.log("login ok", result.email ?? "", "expires", result.apiKeyExpiresAtMs);
process.exit(0);
