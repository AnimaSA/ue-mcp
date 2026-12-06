// @session independent: Renames a call's misnamed keys against the action it names; holds nothing per editor.
/**
 * Accept the parameter names agents most often guess wrong.
 *
 * An action refuses a key it does not take (#1336), naming what it does take.
 * That is the right answer for a real mistake, but a large share of refusals
 * are the same few guesses: `assetPath` for an action that takes `packages`,
 * `properties` for `propertyNames`, `pattern` for `query`, a `timeoutMs` sent
 * as "60000". Each costs a round trip and teaches nothing the next agent keeps.
 *
 * This module renames such a key before validation, but only when:
 *   - the action does not take the key as given (after the category's own folding),
 *   - exactly one alias target is a name the action takes, and the call does
 *     not already give that target under any of its names,
 *   - the value fits the target's declared type, as given, wrapped in an array
 *     (a string for an array of strings) or unwrapped from a one-element array.
 * Anything else is left for validation to refuse with its usual message.
 *
 * A numeric string for a parameter that only takes a number is converted.
 *
 * What was changed is reported on the result as `aliasesApplied` (and
 * `numbersCoerced`), so the caller learns the names the action takes.
 *
 * Only alias names whose meaning is identical for every action the entry can
 * reach. `world`, `pieInstance` and `playerIndex` are deliberately absent: they
 * select different things on different actions.
 */
import type { z } from "zod";
import type { ActionSpec, ToolDef } from "../surface/tool-types.js";
import { actionAccepts, ROUTING_PARAMS } from "../surface/action-schema.js";
import { paramZod } from "../surface/handler-spec.js";
import { MICRO_GATEWAY_CALL, MICRO_GATEWAY_TOOL, microGatewayTargets } from "../surface/context/micro-context.js";
import { isDirectiveResponse } from "../core/directive.js";
import { ErrorCode } from "../core/errors.js";
import type { CallOutcome } from "./call.js";

/** A misnamed key and the names it may mean, in the order they are tried. */
type AliasTable = Readonly<Record<string, readonly string[]>>;

/** Aliases that mean the same thing on every action that takes the target and not the key. */
export const GLOBAL_PARAM_ALIASES: AliasTable = {
  properties: ["propertyNames"],
  propertyName: ["propertyNames"],
  propertyNames: ["propertyName"],
  property: ["propertyName", "propertyNames"],
  assetPath: ["packages", "blueprintPath", "inputActionPath", "materialPath"],
  arguments: ["args"],
  lines: ["maxLines"],
  classPath: ["className"],
  materials: ["materialPaths"],
  actorPath: ["actor"],
};

/** Aliases for every action of one category. Checked before the global table. */
export const CATEGORY_PARAM_ALIASES: Readonly<Record<string, AliasTable>> = {
  material: {
    materialPath: ["assetPath"],
    parentMaterial: ["parentPath"],
  },
};

/** Aliases for one action, keyed `category:action`. Checked first. */
export const ACTION_PARAM_ALIASES: Readonly<Record<string, AliasTable>> = {
  "editor:search_log": { pattern: ["query"] },
  "asset:list": { path: ["directory"], className: ["classFilter"] },
  "asset:fixup_redirectors": { directory: ["paths"] },
  "project:list_content_assets": { path: ["contentPath"] },
  "level:place_actor": { className: ["actorClass"] },
  "blueprint:list_subclasses": { assetPath: ["className"], parentClass: ["className"] },
  "widget:bulk_set_properties": { entries: ["properties"] },
};

/** What `applyParamAliases` changed. */
export interface AliasReport {
  /** Given key -> the name it was renamed to. */
  renamed: Record<string, string>;
  /** Keys whose numeric string became a number. */
  coerced: string[];
}

const NUMERIC = /^\s*-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** The schema the action validates one of its parameters against, when known. */
function schemaFor(tool: ToolDef, spec: ActionSpec, name: string): z.ZodTypeAny | undefined {
  const param = spec.paramSpec?.find((p) => p.name === name);
  if (param) return paramZod(param, { strict: !!spec.strictParams });
  return tool.schema[name] as z.ZodTypeAny | undefined;
}

/** The names one parameter goes by on this action: itself and its declared aliases. */
function namesOf(spec: ActionSpec, name: string): string[] {
  const param = spec.paramSpec?.find((p) => p.name === name);
  return [name, ...(param?.aliases ?? [])];
}

/** The value in the shape the target takes, or undefined when no shape fits. */
function fitValue(schema: z.ZodTypeAny | undefined, value: unknown): { value: unknown } | undefined {
  if (!schema) return { value };
  const shapes: unknown[] = [value];
  if (typeof value === "string" || typeof value === "number") shapes.push([value]);
  if (Array.isArray(value) && value.length === 1) shapes.push(value[0]);
  if (typeof value === "string" && NUMERIC.test(value)) shapes.push(Number(value));
  for (const shape of shapes) {
    if (schema.safeParse(shape).success) return { value: shape };
  }
  return undefined;
}

/** Run the category's own folding, so a spelling it already accepts is not renamed here. */
function folded(tool: ToolDef, params: Record<string, unknown>): Record<string, unknown> {
  const fold = tool.options?.normalizeParams;
  if (!fold) return params;
  try {
    return fold({ ...params });
  } catch {
    return params;
  }
}

/**
 * Rename misnamed keys of one flat call (`action` plus the action's
 * parameters) and convert numeric strings, against the action it names.
 * Returns the same bag when nothing changed.
 */
export function applyParamAliases(
  tool: ToolDef,
  params: Record<string, unknown>,
): { params: Record<string, unknown>; report?: AliasReport } {
  const action = typeof params.action === "string" ? params.action : undefined;
  const spec = action !== undefined && Object.hasOwn(tool.actions, action) ? tool.actions[action] : undefined;
  if (!spec) return { params };

  const out: Record<string, unknown> = { ...params };
  const report: AliasReport = { renamed: {}, coerced: [] };
  const present = (key: string): boolean => out[key] !== undefined;

  const accepts = actionAccepts(spec);
  if (accepts) {
    const after = folded(tool, params);
    const groups = tool.options?.paramGroups ?? [];
    const grouped = (k: string): boolean => groups.some((g) => g.includes(k) && g.some((m) => accepts.keys.has(m)));
    const unknown = Object.keys(params).filter((k) =>
      k !== "action" && params[k] !== undefined && after[k] !== undefined
      && !accepts.keys.has(k) && !ROUTING_PARAMS.has(k) && !grouped(k));
    const tables = [ACTION_PARAM_ALIASES[`${tool.name}:${action}`], CATEGORY_PARAM_ALIASES[tool.name], GLOBAL_PARAM_ALIASES];
    for (const key of unknown) {
      const candidates = tables.find((t) => t && Object.hasOwn(t, key))?.[key] ?? [];
      const taken = candidates.filter((c) => accepts.takes.includes(c));
      if (taken.length !== 1) continue;
      const target = taken[0];
      if (namesOf(spec, target).some(present)) continue;
      const fit = fitValue(schemaFor(tool, spec, target), out[key]);
      if (!fit) continue;
      delete out[key];
      out[target] = fit.value;
      report.renamed[key] = target;
    }
  }

  for (const [key, value] of Object.entries(out)) {
    if (key === "action" || typeof value !== "string" || !NUMERIC.test(value)) continue;
    const schema = schemaFor(tool, spec, key);
    if (!schema || schema.safeParse(value).success) continue;
    const number = Number(value);
    if (!Number.isFinite(number) || !schema.safeParse(number).success) continue;
    out[key] = number;
    report.coerced.push(key);
  }

  const changed = Object.keys(report.renamed).length > 0 || report.coerced.length > 0;
  return changed ? { params: out, report } : { params };
}

/**
 * The same over a micro gateway call (`tools(call, category, method, args)`):
 * the action's parameters sit in `args` and the category is resolved from the
 * gateway's targets.
 */
export function applyGatewayParamAliases(
  targets: readonly ToolDef[] | undefined,
  params: Record<string, unknown>,
): { params: Record<string, unknown>; report?: AliasReport } {
  const tool = targets?.find((t) => t.name === params.category);
  if (!tool || typeof params.method !== "string" || !isPlainObject(params.args)) return { params };
  const inner = applyParamAliases(tool, { ...params.args, action: params.method });
  if (!inner.report) return { params };
  const { action: _method, ...args } = inner.params;
  return { params: { ...params, args }, report: inner.report };
}

/** Either of the above, by the tool the call reached. */
export function applyCallParamAliases(
  tool: ToolDef,
  params: Record<string, unknown>,
): { params: Record<string, unknown>; report?: AliasReport } {
  if (tool.name === MICRO_GATEWAY_TOOL && params.action === MICRO_GATEWAY_CALL) {
    return applyGatewayParamAliases(microGatewayTargets(tool), params);
  }
  return applyParamAliases(tool, params);
}

/** The fields a result carries to say what was renamed. Empty when nothing was. */
export function aliasReportFields(report: AliasReport | undefined): Record<string, unknown> {
  if (!report) return {};
  return {
    ...(Object.keys(report.renamed).length > 0 ? { aliasesApplied: report.renamed } : {}),
    ...(report.coerced.length > 0 ? { numbersCoerced: report.coerced } : {}),
  };
}

/** One line for a refusal or a non-object result. */
export function aliasReportText(report: AliasReport | undefined): string | undefined {
  const fields = aliasReportFields(report);
  return Object.keys(fields).length > 0
    ? `${Object.entries(fields).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(" ")} (renamed to the names this action takes; use them next time)`
    : undefined;
}

/**
 * Say on the call's answer what was renamed: as fields on an object result,
 * after the message of a failure, or as a note before anything else.
 */
export function attachAliasReport(outcome: CallOutcome, report: AliasReport | undefined): CallOutcome {
  const text = aliasReportText(report);
  if (!text) return outcome;
  if (outcome.code === ErrorCode.REFUSED) return outcome;
  if (outcome.code !== undefined) return { ...outcome, message: `${outcome.message ?? ""} ${text}`.trim() };
  const fields = aliasReportFields(report);
  const data = outcome.data;
  if (isDirectiveResponse(data) && isPlainObject(data.result)) {
    return { ...outcome, data: { ...data, result: { ...data.result, ...fields } } };
  }
  if (isPlainObject(data) && !isDirectiveResponse(data)) return { ...outcome, data: { ...data, ...fields } };
  return { ...outcome, notes: [...outcome.notes, text] };
}
