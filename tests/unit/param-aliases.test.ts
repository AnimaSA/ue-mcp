import { describe, expect, it } from "vitest";
import { ALL_TOOLS } from "../../src/tools.js";
import type { ToolDef } from "../../src/surface/tool-types.js";
import {
  applyGatewayParamAliases,
  applyParamAliases,
  attachAliasReport,
} from "../../src/dispatch/param-aliases.js";
import { validateCategoryParams } from "../../src/surface/context/call-envelope.js";
import { prepareCall } from "../../src/dispatch/call-pipeline.js";
import { actionAccepts } from "../../src/surface/action-schema.js";
import { ErrorCode } from "../../src/core/errors.js";

function tool(name: string): ToolDef {
  const found = ALL_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

function alias(category: string, params: Record<string, unknown>) {
  return applyParamAliases(tool(category), params);
}

/** The call passes the category shape and the action's own key check after aliasing. */
function accepted(category: string, params: Record<string, unknown>): Record<string, unknown> {
  const t = tool(category);
  const out = applyParamAliases(t, params).params;
  const flat = validateCategoryParams(t, out);
  const spec = t.actions[String(out.action)];
  const { action, ...rest } = flat;
  prepareCall(rest, { action: String(action), accepts: actionAccepts(spec) });
  return out;
}

describe("parameter aliases", () => {
  it.each([
    ["editor", { action: "get_object_properties", objectPath: "/Game/A.A", properties: ["Health"] }, { properties: "propertyNames" }, { propertyNames: ["Health"] }],
    ["blueprint", { action: "get_cdo_properties", className: "/Game/B.B", propertyName: "Speed" }, { propertyName: "propertyNames" }, { propertyNames: ["Speed"] }],
    ["asset", { action: "get_properties", assetPath: "/Game/A.A", propertyNames: ["Speed"] }, { propertyNames: "propertyName" }, { propertyName: "Speed" }],
    ["editor", { action: "get_property", objectPath: "/Game/A.A", property: "Speed" }, { property: "propertyName" }, { propertyName: "Speed" }],
    ["editor", { action: "search_log", pattern: "Error" }, { pattern: "query" }, { query: "Error" }],
    ["editor", { action: "get_log", lines: 50 }, { lines: "maxLines" }, { maxLines: 50 }],
    ["editor", { action: "invoke_object_function", objectPath: "/Game/A.A", functionName: "F", arguments: { X: 1 } }, { arguments: "args" }, { args: { X: 1 } }],
    ["gameplay", { action: "read_input_action", assetPath: "/Game/IA_Jump.IA_Jump" }, { assetPath: "inputActionPath" }, { inputActionPath: "/Game/IA_Jump.IA_Jump" }],
    ["gas", { action: "get_info", assetPath: "/Game/GA_X.GA_X" }, { assetPath: "blueprintPath" }, { blueprintPath: "/Game/GA_X.GA_X" }],
    ["gas", { action: "epic_get_attribute_values", actorPath: "/Game/Map.Map:PersistentLevel.A" }, { actorPath: "actor" }, { actor: "/Game/Map.Map:PersistentLevel.A" }],
    ["level", { action: "place_actor", className: "PointLight" }, { className: "actorClass" }, { actorClass: "PointLight" }],
    ["asset", { action: "list", path: "/Game/UI", className: "Texture2D" }, { path: "directory", className: "classFilter" }, { directory: "/Game/UI", classFilter: "Texture2D" }],
    ["asset", { action: "fixup_redirectors", directory: "/Game/UI" }, { directory: "paths" }, { paths: ["/Game/UI"] }],
    ["material", { action: "create_instance", parentMaterial: "/Game/M.M", name: "MI_X" }, { parentMaterial: "parentPath" }, { parentPath: "/Game/M.M" }],
    ["material", { action: "set_domain", materialPath: "/Game/M.M", materialDomain: "Surface" }, { materialPath: "assetPath" }, { assetPath: "/Game/M.M" }],
    ["material", { action: "read_graph", assetPath: "/Game/M.M" }, undefined, { assetPath: "/Game/M.M" }],
    ["widget", { action: "bulk_set_properties", assetPath: "/Game/W.W", entries: [{ widgetName: "A", propertyName: "B", value: 1 }] }, { entries: "properties" }, { properties: [{ widgetName: "A", propertyName: "B", value: 1 }] }],
    ["editor", { action: "invoke_static_function", classPath: "/Script/Engine.KismetSystemLibrary", functionName: "F" }, { classPath: "className" }, { className: "/Script/Engine.KismetSystemLibrary" }],
    ["blueprint", { action: "list_subclasses", assetPath: "/Game/BP.BP" }, { assetPath: "className" }, { className: "/Game/BP.BP" }],
  ])("%s %o", (category, params, renamed, expected) => {
    const { params: out, report } = alias(category, params);
    expect(report?.renamed).toEqual(renamed);
    expect(out).toMatchObject(expected);
    for (const from of Object.keys(renamed ?? {})) expect(out).not.toHaveProperty(from);
    expect(() => accepted(category, params)).not.toThrow();
  });

  it("converts a numeric string where only a number is taken", () => {
    const params = { action: "get_log", maxLines: "40", timeoutMs: "60000" };
    const { params: out, report } = alias("editor", params);
    expect(out).toMatchObject({ maxLines: 40, timeoutMs: 60000 });
    expect(report?.coerced.sort()).toEqual(["maxLines", "timeoutMs"]);
    expect(() => validateCategoryParams(tool("editor"), out)).not.toThrow();
  });

  it("leaves a string parameter that looks numeric alone", () => {
    const params = { action: "search_log", query: "123" };
    expect(alias("editor", params).params).toBe(params);
  });

  it("does not rename when the target is already given", () => {
    const params = { action: "search_log", query: "a", pattern: "b" };
    const { params: out, report } = alias("editor", params);
    expect(report).toBeUndefined();
    expect(out).toBe(params);
  });

  it("does not rename a value the target's type refuses", () => {
    // properties as a record of values is a write, not a list of names.
    const params = { action: "get_object_properties", objectPath: "/Game/A.A", properties: { Health: 1 } };
    expect(alias("editor", params).report).toBeUndefined();
    // Two names do not fit a single propertyName.
    const two = { action: "get_properties", assetPath: "/Game/A.A", propertyNames: ["A", "B"] };
    expect(alias("asset", two).report).toBeUndefined();
  });

  it("never aliases world, pieInstance or playerIndex", () => {
    const params = { action: "get_property", objectPath: "/Game/A.A", propertyName: "P", pieInstance: 1, world: "pie" };
    expect(alias("editor", params).report).toBeUndefined();
    expect(() => accepted("editor", params)).toThrow(/does not take/);
  });

  it("does not touch a key the action takes", () => {
    const params = { action: "bulk_set_properties", assetPath: "/Game/W.W", properties: [{ widgetName: "A", propertyName: "B", value: 1 }] };
    expect(alias("widget", params).params).toBe(params);
  });

  it("does not apply an action's alias to another action", () => {
    // pattern -> query is search_log's alone.
    const params = { action: "get_log", pattern: "x" };
    expect(alias("editor", params).report).toBeUndefined();
  });

  it("aliases inside a gateway call", () => {
    const params = { action: "call", category: "editor", method: "search_log", args: { pattern: "Error" } };
    const { params: out, report } = applyGatewayParamAliases(ALL_TOOLS, params);
    expect(out.args).toEqual({ query: "Error" });
    expect(report?.renamed).toEqual({ pattern: "query" });
  });

  it("reports what was renamed on the result", () => {
    const { report } = alias("editor", { action: "search_log", pattern: "Error", timeoutMs: "5000" });
    const ok = attachAliasReport({ data: { matches: [] }, notes: [], media: [], attributed: false }, report);
    expect(ok.data).toEqual({ matches: [], aliasesApplied: { pattern: "query" }, numbersCoerced: ["timeoutMs"] });
    const listed = attachAliasReport({ data: [1, 2], notes: [], media: [], attributed: false }, report);
    expect(listed.notes[0]).toMatch(/aliasesApplied=\{"pattern":"query"\}/);
    const bad = attachAliasReport({ code: ErrorCode.TASK_FAILED, message: "boom", notes: [], media: [], attributed: false }, report);
    expect(bad.message).toMatch(/^boom aliasesApplied=/);
    const untouched = { data: { a: 1 }, notes: [], media: [], attributed: false };
    expect(attachAliasReport(untouched, undefined)).toBe(untouched);
  });
});
