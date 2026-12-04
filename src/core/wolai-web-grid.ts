import type { WebTable } from "./wolai-web-table";
import type { ViewRead } from "./wolai-web-views";

export async function readWebGrid(page: Document, tableBody: Element, headers: Element[], settle: boolean): Promise<ViewRead> {
  const window = page.defaultView;
  if (!window) return { status: "unavailable" };
  const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
  const columns = headers.map((header) => ({
    id: header.getAttribute("data-rbd-draggable-id")?.slice("draggable-".length) ?? "",
    name: header.textContent?.trim() ?? "",
    type: "text",
  }));
  if (columns.length > 255) return { status: "too-large" };
  const byIndex = new Map<number, WebTable["rows"][number]>();
  const readWindow = () => {
    const list = tableBody.querySelector('[data-test-id="virtuoso-item-list"]');
    if (!list) return;
    const style = list.getAttribute("style") ?? "";
    const top = Number(/padding-top:\s*([\d.]+)px/i.exec(style)?.[1] ?? 0);
    const bottom = Number(/padding-bottom:\s*([\d.]+)px/i.exec(style)?.[1] ?? 0);
    const visible = [...list.querySelectorAll('[data-block-id^="dbRow-"]:has(> .database-row-wrapper)')];
    let lastIndex = -1;
    for (const [local, row] of visible.entries()) {
      const recordId = /^dbRow-([a-z0-9]+)-[a-z0-9]+$/i.exec(row.getAttribute("data-block-id") ?? "")?.[1];
      const itemIndex = row.closest("[data-item-index]")?.getAttribute("data-item-index");
      const index = itemIndex == null && !top && !bottom ? local : Number(itemIndex ?? Number.NaN);
      if (!recordId || !Number.isSafeInteger(index) || index < 0) return;
      const cells = new Map([...row.querySelectorAll(".database-cell[data-property-id]")].map((cell) => [cell.getAttribute("data-property-id"), cell]));
      const values: string[] = [];
      for (const column of columns) {
        const original = cells.get(column.id);
        const cell = original?.cloneNode(true) as Element | undefined;
        column.type = original?.getAttribute("data-property-type") || column.type;
        if (!cell) return;
        cell.querySelectorAll(".node-btn").forEach((button) => button.remove());
        const checkbox = cell.querySelector<HTMLInputElement>('input[type="checkbox"]');
        values.push(column.type === "checkbox" && checkbox ? String(checkbox.checked) : cell.textContent?.trim() ?? "");
      }
      const existing = byIndex.get(index);
      if (existing && existing.id !== recordId) return;
      byIndex.set(index, { id: recordId, cells: values });
      lastIndex = Math.max(lastIndex, index);
    }
    return { top, bottom, lastIndex };
  };

  let viewport = readWindow();
  for (let attempt = 0; settle && attempt < 12 && (!viewport || viewport.lastIndex < 0); attempt++) {
    await delay(125);
    viewport = readWindow();
  }
  // Wolai can mount the complete grid before it resolves relation titles. Empty
  // relations have no children, while a rendered chip should have a readable label.
  let firstRelations = true;
  const readSettledWindow = async () => {
    const selector = '.database-cell[data-property-type="relation"]';
    if (!tableBody.querySelector(selector)) return readWindow();
    let last = "", quiet = 0, pending = false;
    const attempts = firstRelations ? 24 : 5;
    firstRelations = false;
    for (let i = 0; i < attempts; i++) {
      const cells = Array.from(tableBody.querySelectorAll(selector));
      const chips = cells.flatMap(cell => Array.from(cell.querySelectorAll("div.d-flex.align-items-center")));
      pending = chips.some(chip => !chip.textContent?.trim());
      const labels = cells.map(cell => cell.textContent?.trim() ?? "").join("\0");
      quiet = labels === last ? quiet + 1 : 0;
      if (!pending && quiet >= 2 && cells.some(cell => cell.textContent?.trim())) break;
      last = labels;
      await delay(125);
    }
    return pending ? undefined : readWindow();
  };
  if (viewport && columns.some(column => column.type === "relation")) viewport = await readSettledWindow();
  const failure = await collectWindows(page, tableBody.querySelector<HTMLElement>("[data-virtuoso-scroller]"),
    byIndex, columns.length, viewport, readSettledWindow);
  if (failure) return failure;
  const ordered = [...byIndex.entries()].sort(([left], [right]) => left - right);
  if (ordered.some(([index], at) => index !== at)) return { status: "partial" };
  const rows = ordered.map(([, value]) => value);
  if (rows.length > 10_000 || rows.length * columns.length > 500_000) return { status: "too-large" };
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) return { status: "partial" };
  return { status: "ready", columns, rows };
}

type WindowState = { top: number; bottom: number; lastIndex: number };
export async function collectWindows<T>(
  page: Document, virtual: HTMLElement | null, byIndex: Map<number,T>, width: number,
  viewport: WindowState | undefined, readWindow: () => WindowState | undefined | Promise<WindowState | undefined>,
): Promise<{ status: "partial" | "too-large" } | undefined> {
  const window = page.defaultView;
  if (!window) return { status: "partial" };
  const delay = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve,ms));
  if (!viewport) return { status: "partial" };
  if (viewport.top > 0 || viewport.bottom > 0) {
    const frame = page.defaultView;
    let scroller = virtual ?? null;
    while (scroller && (scroller.scrollHeight <= scroller.clientHeight
      || !/auto|scroll|overlay/.test(frame?.getComputedStyle?.(scroller).overflowY ?? ""))) scroller = scroller.parentElement;
    const scroll = scroller ?? page.scrollingElement;
    if (!virtual || !scroll || scroll.clientHeight <= 0) return { status: "partial" };
    const initial = scroll.scrollTop;
    const heading = scroll === virtual ? 0 : virtual.getBoundingClientRect().top + initial - (scroller?.getBoundingClientRect().top ?? 0);
    byIndex.clear();
    try {
      scroll.scrollTop = Math.max(0, heading - 24);
      for (let step = 0; step < 1200; step++) {
        // Wait for Virtuoso to render the new window before checking it for gaps.
        await delay(110);
        viewport = await readWindow();
        if (!viewport) return { status: "partial" };
        if (byIndex.size > 10_000 || byIndex.size * width > 500_000) return { status: "too-large" };
        if (!viewport.bottom && viewport.lastIndex >= 0 && byIndex.size === viewport.lastIndex + 1) break;
        const previous = scroll.scrollTop;
        const previousCount = byIndex.size;
        scroll.scrollTop += Math.max(1, Math.floor(scroll.clientHeight * 0.65));
        if (scroll.scrollTop === previous) {
          await delay(450);
          viewport = await readWindow();
          if (!viewport || viewport.bottom || byIndex.size !== viewport.lastIndex + 1) return { status: "partial" };
          break;
        }
        // Give an asynchronously loaded page time to render before advancing again.
        for (let attempt = 0; attempt < 5 && byIndex.size === previousCount; attempt++) {
          await delay(110);
          viewport = await readWindow();
          if (!viewport) return { status: "partial" };
        }
      }
    } finally {
      scroll.scrollTop = initial;
    }
  }
  if (viewport.bottom || byIndex.size !== viewport.lastIndex + 1) return { status: "partial" };
}
