import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveApprovers } from "./approval-router.js";

describe("resolveApprovers", () => {
  it("prefers explicit then owner", () => {
    const ids = resolveApprovers({
      explicitApproverIds: ["a"],
      ownerUserId: "owner",
      riskLevel: "L2",
    });
    assert.deepEqual(ids, ["a"]);
  });

  it("adds owner and initiator for L3", () => {
    const ids = resolveApprovers({
      ownerUserId: "owner",
      initiatorUserId: "user",
      riskLevel: "L3",
    });
    assert.ok(ids.includes("owner"));
    assert.ok(ids.includes("user"));
  });
});
