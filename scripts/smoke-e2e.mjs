#!/usr/bin/env node
/**
 * End-to-end smoke against a running API (+ optional gateway).
 * Usage: node scripts/smoke-e2e.mjs
 */
const API = process.env.PUBLIC_API_URL || process.env.API_URL || "http://127.0.0.1:8080";

async function req(path, init) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers || {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${text}`);
  return body;
}

async function main() {
  console.log("API", API);
  const health = await req("/healthz");
  console.log("healthz", health);

  const status = await req("/api/v1/bootstrap/status");
  console.log("bootstrap", status);

  let token;
  const email = `smoke_${Date.now()}@example.com`;
  const password = "SmokeTest1!";

  if (status.needsBootstrap) {
    const boot = await req("/api/v1/bootstrap", {
      method: "POST",
      body: JSON.stringify({
        orgName: "Smoke Org",
        email,
        password,
        displayName: "Smoke Admin",
      }),
    });
    token = boot.accessToken;
    console.log("bootstrapped as", email);
  } else {
    // try register+login
    try {
      await req("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, displayName: "Smoke User" }),
      });
    } catch {
      /* may already exist */
    }
    try {
      const login = await req("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      token = login.accessToken;
    } catch (e) {
      console.log("login with smoke user failed; bootstrap already done — use existing admin manually");
      console.log(String(e));
      process.exit(0);
    }
  }

  const me = await req("/api/v1/me", { headers: { authorization: `Bearer ${token}` } });
  console.log("me", me.email || me.id);

  const orgs = await req("/api/v1/orgs", { headers: { authorization: `Bearer ${token}` } });
  const orgId = orgs[0]?.orgId;
  console.log("org", orgId);

  const agent = await req("/api/v1/agents", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: "SmokeBot", type: "hermes", orgId }),
  });
  console.log("agent", agent.botId);
  console.log("installCommand preview:", String(agent.installCommand || "").slice(0, 120));

  const spaces = await req("/api/v1/spaces", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ orgId, name: "Smoke Space" }),
  });
  console.log("space", spaces.id);

  await req(`/api/v1/spaces/${spaces.id}/install-template`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ templateKey: "requirement_full" }),
  });
  console.log("template installed");

  console.log("\nSMOKE OK — next: start hermes bridge with bot credentials and chat via Web");
}

main().catch((e) => {
  console.error("SMOKE FAILED", e);
  process.exit(1);
});
