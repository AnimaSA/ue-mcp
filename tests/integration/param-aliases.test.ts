/**
 * Misnamed parameters with one unambiguous meaning are renamed before the call
 * is validated, through the real server over stdio, and the answer says so.
 */
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeBridge } from "../fake-bridge.js";
import { McpServer, Sandbox, type CallResult } from "./harness.js";

let sb: Sandbox;
let game: string;
let bridge: FakeBridge;

beforeAll(async () => {
  sb = new Sandbox();
  game = sb.makeProject("Game", { content: true });
  bridge = await FakeBridge.start({
    projectDir: path.dirname(game),
    handlers: {
      list_dialogs: () => ({ success: true, dialogs: [] }),
      place_actor: (p) => ({ success: true, actorLabel: String(p.label ?? "Light"), actorPath: "/Game/Map.Map:PersistentLevel.Light" }),
    },
    answerAnything: false,
  });
}, 120_000);

afterAll(async () => {
  await bridge?.stop();
  sb.cleanup();
});

async function withServer<T>(strategy: string, body: (s: McpServer) => Promise<T>): Promise<T> {
  const server = await McpServer.start(sb, { port: null, projects: [game], strategy, env: { UE_MCP_DIALOG_MODE: "defer" } });
  try {
    return await body(server);
  } finally {
    await server.close();
  }
}

function lastPlaceActor(): Record<string, unknown> {
  const sent = bridge.calls.filter((c) => c.method === "place_actor");
  return sent[sent.length - 1].params;
}

function resultOf(r: CallResult): Record<string, unknown> {
  expect(r.isError, r.text).toBe(false);
  return JSON.parse(r.blocks[r.blocks.length - 1]) as Record<string, unknown>;
}

describe("parameter aliases", () => {
  it("renames a misnamed key on a lean category call and reports it", async () => {
    await withServer("lean", async (s) => {
      const result = resultOf(await s.call("level", { action: "place_actor", args: { className: "PointLight", timeoutMs: "20000" } }));
      expect(lastPlaceActor().actorClass).toBe("PointLight");
      expect(lastPlaceActor()).not.toHaveProperty("className");
      expect(result.aliasesApplied).toEqual({ className: "actorClass" });
      expect(result.numbersCoerced).toEqual(["timeoutMs"]);

      const refused = await s.call("level", { action: "place_actor", args: { actorClass: "PointLight", pieInstance: 1, notAParam: 1 } });
      expect(refused.isError).toBe(true);
      expect(refused.text).toMatch(/does not take notAParam/);
    });
  }, 120_000);

  it("renames inside a micro gateway call", async () => {
    await withServer("micro", async (s) => {
      const result = resultOf(await s.call("tools", { action: "call", category: "level", method: "place_actor", args: { className: "SpotLight" } }));
      expect(lastPlaceActor().actorClass).toBe("SpotLight");
      expect(result.aliasesApplied).toEqual({ className: "actorClass" });
    });
  }, 120_000);
});
