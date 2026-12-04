import type { WebLayouts } from "./web-layouts";
import { isArray } from "./validation";

export function buildBaseLayouts(layouts: WebLayouts, headers: string[], ids: string[]) {
  const views: Record<string, unknown>[] = [];
  const extra = new Map<string, Record<string, unknown>>(ids.map(id => [id, {}]));
  const sort = (property: string) => [{ property, direction: "ASC" }];
  const used = new Set<string>();
  const unique = (name: string) => { let result = name; for (let n = 2; used.has(result); n++) result = name + " " + n; used.add(result); return result; };
  for (const [index, v] of layouts.views.entries()) {
    const type = v.kind === "form" ? "wolai-form" : v.kind === "timeline" ? "wolai-timeline" : v.kind;
    const view: Record<string, unknown> = { type, name: unique(v.name),
      order: ["file.name", ...v.order.map(n => "note." + headers[n])] };
    if (v.kind === "form") {
      view.fields = v.fields!.map(f => ({ name: headers[f.column], label: f.label, type: layouts.types[f.column], required: f.required,
        ...(f.options?.length ? {options:f.options} : {}), ...(f.initial ? {initial:f.initial} : {}) }));
    } else {
      const position = "_wolai_view_order_" + (index+1);
      const sameOrder = v.members.length === ids.length && v.members.every((id,n) => id === ids[n]);
      if (!sameOrder) v.members.forEach((id,n) => { extra.get(id)![position] = n+1; });
      if (v.members.length < ids.length) view.filters = { and: ["note." + position + " != null"] };
      view.sort = sort("note." + (sameOrder ? "_wolai_order" : position));
      if (v.kind === "timeline") {
        const start = "note." + headers[v.start!];
        view.start = start; view.end = "note." + headers[v.end!];
        view.sort = sort(start);
      }
      if (v.kind === "kanban") {
        const names = new Set(v.groups?.map(g => g.name).filter(Boolean));
        const candidates = new Set(layouts.views.flatMap(source => (source.fields ?? [])
          .filter(field => names.size > 0 && field.options?.length === names.size && field.options.every(option => names.has(option)))
          .map(field => headers[field.column])));
        const sourceProperty = candidates.size === 1 ? [...candidates][0] : undefined;
        const groupKey = sourceProperty ?? "_wolai_group_" + (index+1);
        for (const group of sourceProperty ? [] : v.groups ?? []) {
          if (!group.name) continue; // Bases uses null for the ungrouped column.
          for (const id of group.members) {
            const props = extra.get(id)!;
            const old = props[groupKey];
            props[groupKey] = old === undefined ? group.name : [...(isArray(old) ? old : [old]),group.name];
          }
        }
        view.groupBy = { property: "note." + groupKey, direction:"ASC" };
        if (v.groups?.length) view.groupOrder = v.groups.map(g => g.name || null);
      }
    }
    views.push(view);
  }
  if (!layouts.views.some(v => v.kind === "table" && v.members.length === ids.length)) {
    views.push({type:"table",name:unique("全部记录"),order:["file.name",...headers.map(h=>"note."+h)],sort:sort("note._wolai_order")});
  }
  return { views, extra };
}
