import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyRisk, DEFAULT_RISK_RULES } from "./risk.js";

describe("classifyRisk", () => {
  it("marks rm as L3", () => {
    const level = classifyRisk({ actionType: "shell", command: "rm -rf /data" }, DEFAULT_RISK_RULES);
    assert.equal(level, "L3");
  });

  it("defaults conservatively to L2", () => {
    const level = classifyRisk({ actionType: "unknown_tool", suggested: "L1" }, []);
    assert.equal(level, "L2");
  });
});
