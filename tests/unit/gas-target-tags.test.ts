import { describe, expect, it, vi } from "vitest";
import { gasTool } from "../../src/tools/gas.js";
import type { ToolContext } from "../../src/core/types.js";

function bridgeContext() {
  const call = vi.fn().mockResolvedValue({ success: true });
  return { ctx: { bridge: { call } } as unknown as ToolContext, call };
}

describe("GameplayEffect target-tag action contract", () => {
  it("advertises replacement, atomic modification, and exact component removal", () => {
    expect(gasTool.actions.set_effect_target_tags).toBeDefined();
    expect(gasTool.actions.modify_effect_target_tags).toBeDefined();
    expect(gasTool.actions.remove_effect_target_tags_component).toBeDefined();
  });

  it("declares typed containers and structured changes", () => {
    expect(gasTool.schema.addedTags.safeParse(["Example.TargetTag.Added"]).success).toBe(true);
    expect(gasTool.schema.removedTags.safeParse([]).success).toBe(true);
    expect(gasTool.schema.addedTags.safeParse([17]).success).toBe(false);
    expect(gasTool.schema.ensureComponent.safeParse(true).success).toBe(true);
    expect(gasTool.schema.ensureComponent.safeParse("true").success).toBe(false);

    expect(gasTool.schema.changes.safeParse([
      { tag: "Example.TargetTag.Added", state: "added" },
      { tag: "Example.TargetTag.Inherited", state: "inherited" },
    ]).success).toBe(true);
    expect(gasTool.schema.changes.safeParse([{ tag: "Example.TargetTag.Added" }]).success).toBe(false);
  });

  it("forwards replacement arrays without rewriting them", async () => {
    const { ctx, call } = bridgeContext();
    const addedTags = ["Example.TargetTag.Added"];
    const removedTags = ["Example.TargetTag.Removed"];

    await gasTool.handler(ctx, {
      action: "set_effect_target_tags",
      effectPath: "/Game/Effects/GE_Cooldown",
      addedTags,
      removedTags,
    });

    expect(call).toHaveBeenCalledWith("set_effect_target_tags", {
      effectPath: "/Game/Effects/GE_Cooldown",
      addedTags,
      removedTags,
    }, undefined);
  });

  it("forwards every atomic state transition intact", async () => {
    const { ctx, call } = bridgeContext();
    const changes = [
      { tag: "Example.TargetTag.Added", state: "added" },
      { tag: "Example.TargetTag.Removed", state: "removed" },
      { tag: "Example.TargetTag.Inherited", state: "inherited" },
    ];

    await gasTool.handler(ctx, {
      action: "modify_effect_target_tags",
      effectPath: "/Game/Effects/GE_Cooldown",
      changes,
    });

    expect(call.mock.calls[0][0]).toBe("modify_effect_target_tags");
    expect(call.mock.calls[0][1]).toMatchObject({
      effectPath: "/Game/Effects/GE_Cooldown",
      changes,
    });
  });
});
