import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PROTOCOL_VERSION, assertProtocolCompatible, makeEnvelope } from "./index.js";

describe("protocol", () => {
  it("makes envelope with version", () => {
    const env = makeEnvelope("ping", {
      trace_id: "t1",
      tenant_id: "default",
      payload: {},
    });
    assert.equal(env.protocol_version, PROTOCOL_VERSION);
    assert.equal(env.type, "ping");
  });

  it("checks compatibility", () => {
    assert.equal(assertProtocolCompatible(1), true);
    assert.equal(assertProtocolCompatible(0), false);
  });
});
