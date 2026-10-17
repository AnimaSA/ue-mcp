import { describe, expect, it, vi } from "vitest";
import { editorTool } from "../../src/tools/editor.js";
import type { ToolContext } from "../../src/core/types.js";

function makeContext() {
  const call = vi.fn().mockResolvedValue({ success: true, action: "start" });
  const ctx = { bridge: { call } } as unknown as ToolContext;
  return { ctx, call };
}

describe("editor(start_vr_preview)", () => {
  it("maps to deferred in-process VR Preview bridge request", async () => {
    const { ctx, call } = makeContext();

    await editorTool.handler(ctx, {
      action: "start_vr_preview",
      waitForAssetRegistry: false,
      assetRegistryTimeoutSeconds: 45,
    });

    expect(call).toHaveBeenCalledWith(
      "pie_control",
      {
        pieAction: "start",
        vrPreview: true,
        waitForAssetRegistry: false,
        assetRegistryTimeoutSeconds: 45,
      },
    );
  });

  it("keeps normal play_in_editor requests out of VR Preview", async () => {
    const { ctx, call } = makeContext();

    await editorTool.handler(ctx, {
      action: "play_in_editor",
      pieAction: "start",
      waitForAssetRegistry: false,
      assetRegistryTimeoutSeconds: 45,
    });

    expect(call).toHaveBeenCalledWith(
      "pie_control",
      {
        pieAction: "start",
        waitForAssetRegistry: false,
        assetRegistryTimeoutSeconds: 45,
      },
      undefined,
    );
  });
});
