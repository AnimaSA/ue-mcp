// Opt-in live smoke coverage for the bounded automation-test handler.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getBridge, disconnectBridge, callBridge } from "../setup.js";
import type { EditorBridge } from "../../src/bridge/bridge.js";

let bridge: EditorBridge;

beforeAll(async () => { bridge = await getBridge(); });
afterAll(() => disconnectBridge());

describe("editor - automation safety", () => {
  it("runs the focused fixture and returns idle", async () => {
    const r = await callBridge(bridge, "run_automation_tests", {
      filter: "UE.MCP.Automation.FocusedFixture",
      maxTests: 1,
    });
    expect(r.ok, r.error).toBe(true);
    const result = r.result as Record<string, unknown>;
    expect(result.success).toBe(true);
    expect(result.ran).toBe(1);
    expect(result.passed).toBe(1);
    expect(result.idle).toBe(true);
  });

  it("rejects an unfiltered run before executing tests", async () => {
    const r = await callBridge(bridge, "run_automation_tests", { filter: "", maxTests: 0 });
    expect(r.ok, r.error).toBe(true);
    const result = r.result as Record<string, unknown>;
    expect(result.success).toBe(false);
    expect(result.reason).toBe("test_limit_exceeded");
    expect(result.matched as number).toBeGreaterThan(50);
    expect(result.executed).toBe(false);
    expect((result.ran as number | undefined) ?? 0).toBe(0);
  });

  it("cancels a latent timeout and accepts a subsequent request", async () => {
    const r = await callBridge(bridge, "run_automation_tests", {
      filter: "UE.MCP.Automation.TimeoutFixture",
      maxTests: 1,
      timeoutSeconds: 0.01,
    });
    expect(r.ok, r.error).toBe(true);
    const result = r.result as Record<string, unknown>;
    expect(result.success).toBe(false);
    expect(result.reason).toBe("timeout");
    expect(result.timedOut).toBe(true);
    expect(result.cancelled).toBe(true);
    expect(result.idle).toBe(true);

    const followUp = await callBridge(bridge, "get_project_info");
    expect(followUp.ok, followUp.error).toBe(true);
  });
});
