import { isArray, isRecord, isString } from "./validation";

export type LayoutKind = "table" | "list" | "cards" | "kanban" | "timeline" | "form";
export interface WebFormField {
  column: number;
  label: string;
  required: boolean;
  options?: string[];
  initial?: string;
}
export interface WebLayout {
  name: string;
  kind: LayoutKind;
  order: number[];
  members: string[];
  groups?: { name: string; members: string[] }[];
  fields?: WebFormField[];
  start?: number;
  end?: number;
}
export interface WebLayouts {
  types: string[];
  views: WebLayout[];
  skipped: string[];
}
export function parseWebLayouts(value: unknown, width: number, ids: Set<string>, invalid: () => Error): WebLayouts {
  const column = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n < width;
  const strings = (v: unknown, max: number): v is string[] => isArray(v) && v.length <= max && v.every(isString);
  const members = (v: unknown): v is string[] => strings(v, ids.size) && new Set(v).size === v.length && v.every(id => ids.has(id));
  if (!isRecord(value) || !strings(value.types, width) || value.types.length !== width || !strings(value.skipped, 100)
    || !isArray(value.views) || !value.views.length || value.views.length > 100) throw invalid();
  const views: WebLayout[] = [];
  for (const v of value.views) {
    if (!isRecord(v) || !isString(v.name) || !v.name.trim() || !isString(v.kind)
      || !["table", "list", "cards", "kanban", "timeline", "form"].includes(v.kind)
      || !isArray(v.order) || !v.order.every(column) || !members(v.members)) throw invalid();
    const view: WebLayout = { name: v.name, kind: v.kind as LayoutKind, order: [...new Set(v.order)], members: v.members };
    if (v.kind === "form") {
      if (!isArray(v.fields) || !v.fields.length || v.fields.length > width) throw invalid();
      view.fields = v.fields.map(f => {
        if (!isRecord(f) || !column(f.column) || !isString(f.label) || typeof f.required !== "boolean"
          || (f.options !== undefined && !strings(f.options, 10000)) || (f.initial !== undefined && !isString(f.initial))) throw invalid();
        return { column: f.column, label: f.label, required: f.required, options: f.options, initial: f.initial };
      });
      if (new Set(view.fields.map(f => f.column)).size !== view.fields.length) throw invalid();
    }
    if (v.kind === "kanban") {
      if (!isArray(v.groups) || v.groups.length > 1000) throw invalid();
      const inView = new Set(view.members);
      view.groups = v.groups.map(g => {
        if (!isRecord(g) || !isString(g.name) || !members(g.members) || !g.members.every(id => inView.has(id))) throw invalid();
        return { name: g.name, members: g.members };
      });
      const covered = new Set(view.groups.flatMap(group => group.members));
      if (covered.size !== inView.size) throw invalid();
    }
    if (v.kind === "timeline") {
      if (!column(v.start) || !column(v.end)) throw invalid();
      view.start = v.start; view.end = v.end;
    }
    views.push(view);
  }
  return { types: value.types, views, skipped: value.skipped };
}

/** Calendar dates remain strings in YAML, including years before 1000. */
export function displayDate(value: string): string | undefined {
  const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(value.trim());
  if (!parts) return;
  const [, year, month, day, hour, minute, second] = parts;
  const date = year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");
  const time = hour === undefined ? "" : "T" + hour.padStart(2, "0") + ":" + minute + (second ? ":" + second : "");
  const result = date + time;
  const parsed = new Date(date + "T00:00:00Z");
  if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    && (hour === undefined || (+hour < 24 && +minute < 60 && +(second || 0) < 60))) return result;
}

export function webProperty(value: string, type: string): string | number | boolean | null {
  if (!value.trim()) return null;
  if (type === "date") return displayDate(value) ?? value;
  if (type === "checkbox" && /^(true|false)$/.test(value)) return value === "true";
  if (type === "number") {
    const number = value.trim().match(/^(?:[¥￥$€£]\s*)?([-+]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)(%)?$/);
    if (number && Number.isFinite(Number(number[1].replace(/,/g, "")))) return Number(number[1].replace(/,/g, "")) / (number[2] ? 100 : 1);
  }
  return value;
}
