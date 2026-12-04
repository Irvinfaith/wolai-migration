import { collectWindows, readWebGrid } from "./wolai-web-grid";
import { displayDate, type LayoutKind, type WebFormField, type WebLayout } from "./web-layouts";
import type { WebTable, WebTableCapture } from "./wolai-web-table";

type Column = { id: string; name: string; type: string; labelOnly?: boolean };
type Rows = WebTable["rows"];
type Failure = Exclude<WebTableCapture, { status: "ready" }>;
export type ViewRead = Failure | { status: "ready"; columns: Column[]; rows: Rows };
type Snapshot = {
  name: string; kind: LayoutKind; columns: Column[]; rows: Rows;
  fields?: WebFormField[]; groups?: WebLayout["groups"];
};
const pause = (page: Document, ms: number) => new Promise<void>((resolve, reject) => {
  const window = page.defaultView;
  if (!window) { reject(new Error("The source page has no active window.")); return; }
  window.setTimeout(resolve, ms);
});
const clean = (el?: Element | null) => el?.textContent?.trim() ?? "";
const all = <E extends Element = HTMLElement>(root: ParentNode | null, selector: string): E[] =>
  root ? Array.from(root.querySelectorAll<E>(selector)) : [];

function locate(page: Document, id: string) {
  const body = page.querySelector(`[data-database-block-id="${id}"]`);
  const grid = body?.closest('[data-view-type="table"]');
  const headers = all(grid ?? null, `[data-rbd-droppable-id="${id}-database-header-list"] [data-rbd-draggable-id^="draggable-"]`);
  const area = page.querySelector(`[data-block-id="${id}"] [data-area="database"]`) ?? page.getElementById("database-block-" + id) ?? body;
  const form = area?.querySelector("#wolai-form-editor");
  const selector = ".database-gantt-area, .database-list-area, .database-gallery-area, .database-board-area, [data-area=board-column][data-view-type]";
  const other = area?.matches(selector) ? area : area?.querySelector(selector);
  const type = other?.getAttribute("data-view-type") ?? other?.className.match(/database-(gantt|list|gallery|board)-area/)?.[1];
  const kinds: Record<string, LayoutKind> = { gantt: "timeline", list: "list", gallery: "cards", board: "kanban" };
  const kind = headers.length && body ? "table" : form ? "form" : type ? kinds[type] : undefined;
  return { area, body, headers, form, kind };
}

function tabsFor(page: Document, id: string) {
  const root = page.querySelector(`[data-rbd-droppable-id="${id}-table-view-tabs"]`);
  return all(root, ':scope > [role="button"]');
}
function tabKey(el: Element, id: string) {
  return el.getAttribute("data-rbd-draggable-id")?.slice(("draggable-" + id + "-").length);
}
function currentTab(page: Document, id: string, tabs: HTMLElement[]) {
  const { area } = locate(page, id);
  const viewId = area?.querySelector("[data-view-id]")?.getAttribute("data-view-id");
  return tabs.find(t => tabKey(t,id) === viewId && viewId)
    ?? tabs.find(t => t.getAttribute("aria-selected") === "true" || t.firstElementChild?.classList.contains("_3_mJ0"))
    ?? tabs.find(t => { const key = tabKey(t,id); return key && area?.querySelector(`[id="icon-${key}"],[id="cover-image-container-${key}"]`); });
}
async function activate(page: Document, id: string, tab: HTMLElement) {
  const old = locate(page, id);
  const key = tabKey(tab, id);
  (tab.firstElementChild as HTMLElement ?? tab).click();
  for (let i = 0; i < 32; i++) {
    await pause(page, 75);
    const state = locate(page, id);
    const marker = state.area?.querySelector("[data-view-id]")?.getAttribute("data-view-id");
    if (state.kind && (marker && key ? marker === key : state.kind !== old.kind || state.body !== old.body || !key
      || currentTab(page, id, tabsFor(page,id))?.getAttribute("data-rbd-draggable-id") === tab.getAttribute("data-rbd-draggable-id"))) return state;
  }
  const state = locate(page,id);
  const shown = state.area?.querySelector("[data-view-id]")?.getAttribute("data-view-id");
  return key && shown && key !== shown ? { ...state, kind: undefined } : state;
}

async function readForm(page: Document, editor: Element) {
  const columns: Column[] = [], fields: WebFormField[] = [];
  for (const area of all(editor, ".form-input-area")) {
    const labelEl = area.previousElementSibling;
    const label = labelEl?.querySelector<HTMLInputElement>('input[placeholder="显示名称"]')?.value
      || clean(labelEl?.querySelector("label")) || clean(labelEl).replace(/必填$/, "").trim();
    if (!label) return;
    const input = area.querySelector<HTMLInputElement>("input");
    const choice = area.querySelector<HTMLElement>('[aria-label="点击选择"]');
    const type = area.querySelector('[aria-label="点击选择时间"],input[type=date]') ? "date" : choice ? "select"
      : input?.type === "checkbox" ? "checkbox" : input?.type === "number" || input?.classList.contains("editor-input-area") ? "number" : "text";
    const key = area.querySelector('[id^=editor-input-cell-]')?.id.match(/-([a-z0-9]+)-editor-input$/i)?.[1];
    const field: WebFormField = { column: columns.length, label, required: !!labelEl?.querySelector('[required], [aria-required=true]') || /必填\s*$/.test(clean(labelEl)) };
    if (choice) {
      const initial = clean(choice);
      if (initial) field.initial = initial;
      if (!page.querySelector("#tag-list")) {
        choice.click();
        let menu: Element | null = null;
        for (let i=0; i<10 && !menu; i++) { await pause(page, 35); menu = page.querySelector("#tag-list"); }
        const popup = menu?.closest(".MuiPopover-root");
        if (menu) field.options = [...new Set(all(menu, '[data-rbd-draggable-id^="draggable-tag-"]').map(clean).filter(Boolean))];
        popup?.querySelector<HTMLElement>(":scope > .MuiBackdrop-root")?.click();
        for (let wait=0; wait<15 && menu?.isConnected; wait++) await pause(page, 35);
      }
    }
    columns.push({ id: key || "form-" + label + "-" + columns.filter(c => c.name === label).length, name: label, type });
    fields.push(field);
  }
  return fields.length ? { columns, fields } : undefined;
}

// List and gallery cards omit property IDs on some Wolai builds. Read the same ordered
// field settings shown to the user; never toggle field visibility or change the view.
async function cardFields(page: Document, id: string): Promise<Column[]> {
  const toolbar = page.getElementById("table-operate-" + id);
  const button = all(toolbar, "button").find(e => /^(视图配置|View settings)$/i.test(clean(e)));
  if (!button || page.querySelector(".MuiPopover-root")) return [];
  button.click();
  let tab: HTMLElement | undefined;
  let popup: Element | null = null;
  try {
    for (let i=0; i<12 && !tab; i++) {
      await pause(page, 40);
      tab = all(page, '[role="tab"]').find(e => /^(字段|Properties|Fields)$/i.test(clean(e)));
    }
    if (!tab) return [];
    popup = tab.closest(".MuiPopover-root");
    tab.click();
    let panel = page.getElementById("tabpanel-property_config");
    for (let i=0; i<12 && !panel; i++) { await pause(page, 35); panel = page.getElementById("tabpanel-property_config"); }
    const closedEye = panel?.querySelector('[aria-label="隐藏全部"] path')?.getAttribute("d");
    return all(panel, '[id^="property-config-list-"]').filter(el => !closedEye || el.lastElementChild?.querySelector("path")?.getAttribute("d") !== closedEye)
      .map(el => ({ id: el.id.slice("property-config-list-".length), name: clean(el), type: "text" }));
  } finally {
    popup?.querySelector<HTMLElement>(":scope > .MuiBackdrop-root")?.click();
  }
}

const rowId = (row: Element) => /^dbRow-(?:timeline-)?([a-z0-9]+)-[a-z0-9]+$/i.exec(row.getAttribute("data-block-id") ?? "")?.[1];
function recordTitle(row: Element) {
  const primary = row.querySelector('.database-cell[data-property-type=primary], .text-break:has([data-section-index]), [data-property-type=primary]');
  if (!primary) {
    const placeholder = row.querySelector(".text-break");
    if (row.getAttribute("data-view-type") === "board" && placeholder
      && (/^(?:无标题|未命名|untitled)$/i.test(clean(placeholder)) || placeholder.querySelector(":scope > span:empty") && !clean(placeholder))) return "";
    return undefined;
  }
  const parts = all(primary, "[data-section-index]");
  if (parts.length) return parts.map(el => el.textContent ?? "").join("").trim();
  const copy = primary.cloneNode(true) as Element;
  copy.querySelectorAll(".node-btn").forEach(el => el.remove());
  return clean(copy);
}

async function loadRemaining(area: Element) {
  for (let i=0; i<210; i++) {
    const label = /^(?:加载更多|显示更多|Load more)\s*(?:[（(]?\s*\d+\s*(?:条|项)?[）)]?)?\s*(?:内容|记录|records)?$/i;
    const more = all(area, 'button,[role="button"],div,span').find(el =>
      !el.closest(".database-row-wrapper") && label.test(clean(el)) &&
      Array.from(el.childNodes).some(node => node.nodeType === 3 && label.test(node.textContent?.trim() ?? "")));
    if (!more) return true;
    const before = area.querySelectorAll(".database-row-wrapper").length;
    more.click();
    for (let wait=0; wait<20 && more.isConnected && area.querySelectorAll(".database-row-wrapper").length === before; wait++) await pause(area.ownerDocument, 100);
    if (more.isConnected && area.querySelectorAll(".database-row-wrapper").length === before) return false;
    if (area.querySelectorAll(".database-row-wrapper").length > 10000) return false;
  }
  return false;
}

function boardColumnKey(el: Element): string | null {
  const wrapper = el.closest('[data-rbd-draggable-id^="column-"]');
  return wrapper?.getAttribute("data-rbd-draggable-id")?.slice("column-".length)
    ?? el.closest("[data-column-id]")?.getAttribute("data-column-id") ?? null;
}

async function cardElements(page: Document, area: Element): Promise<HTMLElement[] | Failure> {
  const selector = '.database-row-wrapper[data-area="page-block"][data-block-id^="dbRow-"]:not([data-in-timeline])';
  const lists = all(area,'[data-test-id="virtuoso-item-list"]');
  if (!lists.length) return all(area,selector);
  const outside = all(area,selector).filter(el => !el.closest('[data-test-id="virtuoso-item-list"]'));
  for (const list of lists) {
    const padding = (name: string) => Number.parseFloat(list.style.getPropertyValue(name)) || 0;
    if (!padding("padding-top") && !padding("padding-bottom")) { outside.push(...all(list,selector)); continue; }
    const windows = new Map<number,{ids:string; rows:HTMLElement[]}>();
    const read = () => {
      let lastIndex = -1;
      for (const item of all(list,"[data-item-index]")) {
        const index = Number(item.getAttribute("data-item-index"));
        if (!Number.isSafeInteger(index) || index < 0) return;
        const items = all(item,selector);
        const ids = items.map(rowId).join("/");
        const known = windows.get(index);
        if (known && known.ids !== ids) return;
        if (!known) windows.set(index,{ids,rows:items.map(el => {
          const copy = el.cloneNode(true) as HTMLElement;
          const group = boardColumnKey(el);
          if (group !== null) copy.setAttribute("data-column-id",group);
          return copy;
        })});
        lastIndex = Math.max(lastIndex,index);
      }
      return {top:padding("padding-top"),bottom:padding("padding-bottom"),lastIndex};
    };
    const fail = await collectWindows(page,list.closest("[data-virtuoso-scroller]"),windows,1,read(),read);
    if (fail) return fail;
    for (const [,chunk] of [...windows].sort(([a],[b])=>a-b)) outside.push(...chunk.rows);
  }
  return outside;
}

// Cards alternate field captions (sometimes hidden) with their values. A gallery
// can put the title in the middle of the card or give the title its own caption.
function labelledCardFields(row: Element) {
  let title = row.querySelector(".text-break");
  while (title && title !== row) {
    if (title.nextElementSibling?.matches(".align-items-center") || title.previousElementSibling?.matches(".align-items-center")) {
      const fields: { name: string; value: string; occurrence: number }[] = [];
      const occurrences = new Map<string, number>();
      for (const label of Array.from(title.parentElement?.children ?? [])) {
        if (!label.matches(".align-items-center")) continue;
        const name = clean(label.lastElementChild);
        const value = label.nextElementSibling;
        if (!name || !value || value === title || value.matches(".align-items-center, .board-card-menu")) continue;
        const occurrence = (occurrences.get(name) ?? 0) + 1;
        occurrences.set(name, occurrence);
        fields.push({ name, value: clean(value), occurrence });
      }
      if (fields.length) return fields;
    }
    title = title.parentElement;
  }
  return [];
}

async function readCards(page: Document, id: string, area: Element, kind: LayoutKind, name: string): Promise<Snapshot | Failure> {
  if (!await loadRemaining(area)) return { status: "partial" };
  const columns: Column[] = [{ id: "primary", name: "名称", type: "primary" }];
  const rows: Rows = [], seen = new Set<string>();
  const elements = await cardElements(page,area);
  if (!Array.isArray(elements)) return elements;
  if (elements.length > 10000) return {status:"too-large"};
  let groups: WebLayout["groups"];
  if (kind === "kanban") {
    const members = new Map<string, Set<string>>();
    for (const element of elements) {
      const key = boardColumnKey(element);
      const id = rowId(element);
      if (key === null || !id) return { status: "partial" };
      if (!members.has(key)) members.set(key, new Set());
      members.get(key)!.add(id);
    }
    groups = [];
    const headers = all(area, '.board-column-header[data-column-id], .board-column-header[data-area="board-column"]');
    for (const header of headers) {
      const key = boardColumnKey(header);
      if (key === null) return { status: "partial" };
      const ids = [...members.get(key) ?? []];
      const count = /(?:^|\s)(\d+)\s*$/.exec(header.innerText ?? clean(header))?.[1];
      if (count !== undefined && ids.length !== Number(count)) return { status: "partial" };
      groups.push({ name: header.getAttribute("data-column-value") ?? "", members: ids });
      members.delete(key);
    }
    if (members.size) return { status: "partial" };
  }

  const ranges = new Map<string, string[]>();
  if (kind === "timeline") {
    columns.push({ id: "timeline-start", name: "开始日期", type: "date" }, { id: "timeline-end", name: "结束日期", type: "date" });
    for (const bar of all(area, '[data-in-timeline=true][data-block-id^="dbRow-timeline-"]')) {
      const key = rowId(bar);
      const label = bar.getAttribute("aria-label") || "";
      const dates = label.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?/g) ?? [];
      const [startDate, endDate] = dates.map(displayDate);
      if (!key || !startDate || dates.length > 2 || (dates.length === 2 && !endDate)) return { status: "partial" };
      ranges.set(key, [startDate, endDate ?? startDate]);
    }
  }
  let settings: Column[] | undefined;
  for (const el of elements) {
    const key = rowId(el), title = recordTitle(el);
    if (!key || title === undefined) return { status: "partial" };
    if (seen.has(key)) continue;
    seen.add(key);
    const cells = [title];
    if (kind === "timeline") {
      const dates = ranges.get(key);
      if (dates) cells.push(...dates);
      else if (el.matches('[aria-label="未排期"],[aria-label="未设日期"]') || el.querySelector('[aria-label="未设日期"]')) cells.push("", "");
      else return { status: "partial" };
    } else {
      const primary = el.querySelector('.text-break:has([data-section-index]),[data-property-type=primary]');
      const keyed = all(el, "[data-property-id]").filter(e => e.getAttribute("data-property-type") !== "primary" && e !== el);
      const labelled = (kind === "kanban" || kind === "cards") && !keyed.length ? labelledCardFields(el) : [];
      if (labelled.length) {
        for (const field of labelled) {
          const key = "card-caption-" + field.occurrence + "-" + field.name;
          let index = columns.findIndex(c => c.id === key);
          if (index < 0) {
            index = columns.length;
            columns.push({ id: key, name: field.name, type: "text", labelOnly: true });
          }
          cells[index] = field.value;
        }
      } else if (keyed.length) {
        for (const field of keyed) {
          const key = field.getAttribute("data-property-id")!;
          let index = columns.findIndex(c => c.id === key);
          if (index < 0) { index = columns.length; columns.push({ id: key, name: field.getAttribute("data-property-name") || field.getAttribute("aria-label") || "字段 " + index, type: field.getAttribute("data-property-type") || "text" }); }
          cells[index] = clean(field);
        }
      } else if (primary) {
        // Cards without property IDs still expose their displayed values beside the title.
        const titleBox = el.firstElementChild?.firstElementChild;
        let properties = titleBox?.contains(primary) ? Array.from(titleBox.nextElementSibling?.children ?? []) : [];
        if (!properties.length && kind !== "list") {
          let branch: Element | null = primary;
          while (branch && branch !== el && !properties.length) {
            const siblings = branch.parentElement ? Array.from(branch.parentElement.children) : [];
            properties = siblings.slice(siblings.indexOf(branch) + 1).filter(node =>
              !node.matches("button, .node-btn, [role=button]") && !!clean(node));
            branch = branch.parentElement;
          }
          if (properties.length === 1 && properties[0].children.length > 1) properties = Array.from(properties[0].children);
        }
        if (properties.length) {
          settings ??= await cardFields(page,id);
          for (let n=0; n<properties.length; n++) {
            const column = settings.length === properties.length ? settings[n] : undefined;
            if (!columns[n+1]) columns.push(column ?? { id: "visible-" + n, name: (kind === "list" ? "列表字段 " : "卡片字段 ") + (n+1), type: "text" });
            cells.push(clean(properties[n]));
          }
        }
      }
    }
    rows.push({ id: key, cells });
  }
  if (kind === "timeline" && [...ranges.keys()].some(key => !seen.has(key))) return { status: "partial" };
  return { kind, name, columns, rows, groups };
}

function combine(snapshots: Snapshot[], skipped: string[], sourceUrl: string, title: string): WebTableCapture {
  const columns: Column[] = [];
  const indexes = new Map<Snapshot, number[]>();
  // Use the property IDs from the grid even when the first tab is a form with display aliases.
  const priority = (s: Snapshot) => s.kind === "table" ? 0 : s.kind === "form" ? 2 : 1;
  const byPriority = [...snapshots].sort((a,b) => priority(a)-priority(b));
  for (const s of byPriority) {
    const matches = s.columns.map(c => columns.findIndex(k => k.id === c.id || (c.type === "primary" && k.type === "primary")));
    for (const [i,c] of s.columns.entries()) {
      if (matches[i] >= 0 || !c.labelOnly || s.columns.filter(other => other.name === c.name).length !== 1) continue;
      const candidates = columns.filter(k => k.name === c.name);
      if (candidates.length === 1) matches[i] = columns.indexOf(candidates[0]);
    }
    if (s.kind === "form") {
      for (const [i,c] of s.columns.entries()) {
        if (matches[i] < 0) matches[i] = columns.findIndex((k,j) => !matches.includes(j) && k.name === c.name);
      }
      for (const [i,c] of s.columns.entries()) {
        const unresolved = s.columns.filter((other,n) => matches[n] < 0 && other.type === c.type);
        const possible = columns.map((k,n) => !matches.includes(n) && k.type === c.type ? n : -1).filter(n => n >= 0);
        if (matches[i] < 0 && unresolved.length === 1 && possible.length === 1) matches[i] = possible[0];
      }
    }
    for (const [i,c] of s.columns.entries()) {
      if (matches[i] < 0) { matches[i] = columns.length; columns.push({...c}); }
      else if (columns[matches[i]].type === "text" && c.type !== "text") columns[matches[i]].type = c.type;
    }
    indexes.set(s,matches);
  }
  if (columns.length > 255) return { status: "too-large" };
  const data = new Map<string,string[]>();
  for (const s of snapshots) {
    for (const row of s.rows) if (!data.has(row.id)) data.set(row.id, Array<string>(columns.length).fill(""));
  }
  // Preserve source row order, and prefer grid values over the formatted captions
  // on cards even when the gallery is the first tab.
  for (const s of byPriority) {
    const order = indexes.get(s)!;
    for (const row of s.rows) {
      const cells = data.get(row.id)!;
      row.cells.forEach((value,n) => { if (value && !cells[order[n]]) cells[order[n]] = value; });
    }
  }
  const views: WebLayout[] = [];
  for (const s of snapshots) {
    const order = indexes.get(s)!;
    const view: WebLayout = { name: s.name, kind: s.kind, order: [...new Set(order)], members: s.rows.map(r => r.id) };
    if (s.fields) view.fields = s.fields.map(f => ({...f, column: order[f.column]}));
    if (s.groups) view.groups = s.groups;
    if (s.kind === "timeline") { view.start = order[1]; view.end = order[2]; }
    views.push(view);
  }
  if (data.size > 10000 || data.size * columns.length > 500000) return { status: "too-large" };
  if (!data.size && !views.some(v => v.kind === "form")) return { status: "empty" };
  if (!columns.some(c => c.type === "primary")) (columns.find(c => c.type === "text") ?? columns[0]).type = "primary";
  return { status: "ready", table: { format:"wolai-migration-web-table-v2", sourceUrl, title,
    headers: columns.map(c => c.name), rows: [...data].map(([id,cells]) => ({id,cells})),
    layouts: { types: columns.map(c => c.type), views, skipped } } };
}

export async function captureWolaiWebTable(page = document, address = location.href): Promise<WebTableCapture> {
  const url = new URL(address);
  const pageId = /^\/([a-z0-9]+)\/?$/i.exec(url.pathname)?.[1];
  const block = /^#([a-z0-9]+)$/i.exec(url.hash)?.[1];
  if (!pageId || !["https://www.wolai.com","https://wolai.com"].includes(url.origin)) return { status: "not-a-table" };
  const id = block ?? pageId;
  const tabs = tabsFor(page,id);
  const initial = currentTab(page,id,tabs);
  const snapshots: Snapshot[] = [], skipped: string[] = [];
  const fallbackNames: Record<LayoutKind,string> = { table:"表格", list:"列表", cards:"画廊", kanban:"看板", form:"表单", timeline:"时间轴" };
  const sourceOrder = new Map<Snapshot, number>();
  let current = initial;
  let changed = false;
  let incomplete: Failure | undefined;
  const skipIncomplete = (name: string, failure: Failure) => {
    incomplete = failure;
    skipped.push(name + "（" + (failure.status === "too-large" ? "超出读取上限" : "未能核对全部行或列") + "）");
  };
  if (tabs.length > 100) return { status: "too-large" };
  try {
    const targets = tabs.length ? (initial ? [initial,...tabs.filter(t=>t!==initial)] : tabs) : [undefined];
    for (const [n,tab] of targets.entries()) {
      let state = locate(page,id);
      if (n === 0 && tab && tab === initial && !state.kind) {
        for (let wait=0; wait<40 && !state.kind; wait++) { await pause(page, 90); state = locate(page,id); }
      }
      if (tab && (initial ? current !== tab : !state.kind || n > 0)) {
        if (!tabKey(tab,id) && !/^(表格视图|table view)$/i.test(clean(tab))) continue;
        state = await activate(page,id,tab);
        changed = true; current = tab;
        // The visual tab switches before the previous view's records are replaced.
        if (state.kind && tabKey(tab,id)) { await pause(page, 450); state = locate(page,id); }
      }
      const kind = state.kind;
      if (!kind) { if (tab) skipped.push(clean(tab)); continue; }
      const name = clean(tab) || fallbackNames[kind];
      if (kind === "table" && state.body) {
        const grid = await readWebGrid(page,state.body,state.headers,changed || tabs.length > 1);
        if (grid.status !== "ready") { skipIncomplete(name,grid); continue; }
        snapshots.push({ kind, name, columns:grid.columns, rows:grid.rows });
      } else if (kind === "form" && state.form) {
        const form = await readForm(page,state.form);
        if (!form) { skipIncomplete(name,{status:"partial"}); continue; }
        snapshots.push({kind,name,...form,rows:[]});
      } else if (state.area) {
        // A view shell can appear before its records.
        if (!state.area.querySelector(".database-row-wrapper")) await pause(page, 420);
        const snapshot = await readCards(page,id,state.area,kind,name);
        if ("status" in snapshot) { skipIncomplete(name,snapshot); continue; }
        snapshots.push(snapshot);
      }
      const captured = snapshots.at(-1);
      if (captured) sourceOrder.set(captured, tab ? tabs.indexOf(tab) : 0);
    }
  } finally {
    if (changed && initial && current !== initial) {
      const original = tabsFor(page,id).find(t => tabKey(t,id) === tabKey(initial,id));
      if (original) await activate(page,id,original);
    }
  }
  if (incomplete && !snapshots.some(s => s.rows.length || s.kind === "form")) return incomplete;
  if (!snapshots.length) {
    const text = page.title + "\n" + (page.body?.textContent ?? "");
    if (/尚未登录\s*wolai|登录或注册/i.test(text)) return { status:"login" };
    if (/该页面无法公开访问|没有访问权限|无权访问|页面不存在/.test(text)) return { status:"unavailable" };
    return { status:"not-a-table" };
  }
  snapshots.sort((a,b) => sourceOrder.get(a)! - sourceOrder.get(b)!);
  return combine(snapshots,skipped,url.origin+"/"+pageId+(block?"#"+block:""),page.title||"数据表格");
}
