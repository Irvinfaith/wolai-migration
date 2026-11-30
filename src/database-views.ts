import { BasesView, type QueryController } from "obsidian";
import { displayDate } from "./core/web-layouts";
import { errorMessage, isRecord, isString } from "./core/validation";

export type FormValue = string | number | boolean | string[] | null;
type SaveForm = (id: string, folder: string, values: Map<string, FormValue>) => Promise<unknown>;

export class WolaiFormView extends BasesView {
  type = "wolai-form";
  private lastConfig = "";
  constructor(controller: QueryController, private container: HTMLElement, private save: SaveForm) { super(controller); }

  onDataUpdated() {
    const fields = this.config.get("fields"), folder = this.config.get("recordsFolder"), id = this.config.get("databaseId");
    const signature = JSON.stringify([fields,folder,id]);
    if (signature === this.lastConfig) return; // An unrelated vault update must not erase a draft.
    this.lastConfig = signature;
    this.container.empty();
    if (!Array.isArray(fields) || !fields.length || !isString(folder) || !isString(id)) {
      this.container.createEl("p", { text:"从 wolai 导入表单后，可在这里填写记录。" });
      return;
    }
    const form = this.container.createEl("form", { cls:"wolai-record-form" });
    const inputs = new Map<string, () => FormValue>();
    for (const field of fields) {
      if (!isRecord(field) || !isString(field.name) || !isString(field.label)) continue;
      const label = form.createEl("label", { text: field.label + (field.required ? " *" : "") });
      const initial = isString(field.initial) ? field.initial : "";
      if (["select","multi_select"].includes(String(field.type)) && Array.isArray(field.options) && field.options.length) {
        const select = label.createEl("select");
        select.multiple = field.type === "multi_select";
        select.required = field.required === true;
        if (!select.multiple) select.createEl("option", { text:"",value:"" });
        for (const option of new Set([...field.options,initial].filter((s): s is string => isString(s) && !!s))) {
          select.createEl("option", {text:option,value:option}).defaultSelected = option === initial;
        }
        inputs.set(field.name, () => select.multiple ? Array.from(select.selectedOptions,o=>o.value) : select.value || null);
      } else {
        const type = field.type === "number" ? "number" : field.type === "date" ? "date" : field.type === "checkbox" ? "checkbox" : "text";
        const input = label.createEl("input", {type});
        if (type === "number") input.step = "any";
        input.required = field.required === true;
        input.defaultValue = initial;
        inputs.set(field.name, () => type === "checkbox" ? input.checked : !input.value ? null : type === "number" ? input.valueAsNumber : input.value);
      }
    }
    const submit = form.createEl("button", {text:"保存到本地表格",type:"submit",cls:"mod-cta"});
    const status = form.createDiv({cls:"wolai-form-status",attr:{"aria-live":"polite"}});
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || !form.reportValidity()) return;
      submit.disabled = true;
      try {
        await this.save(id,folder,new Map([...inputs].map(([key,read]) => [key,read()])));
        form.reset();
        status.setText("已保存到本地表格");
      } catch (error) { status.setText("保存失败：" + errorMessage(error)); }
      finally { submit.disabled = false; }
    };
  }
}

export class WolaiTimelineView extends BasesView {
  type = "wolai-timeline";
  constructor(controller: QueryController, private container: HTMLElement) { super(controller); }
  onDataUpdated() {
    this.container.empty();
    const start = this.config.getAsPropertyId("start"), end = this.config.getAsPropertyId("end");
    if (!start || !end) { this.container.createEl("p",{text:"请选择开始和结束日期字段。"}); return; }
    const getDate = (value: unknown) => typeof value === "string" ? displayDate(value) : undefined;
    const toTime = (s: string) => Date.parse(s.length === 10 ? s + "T00:00:00Z" : s + "Z");
    const rows = this.data.data.map(({file}) => {
      const data = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const from = getDate(data?.[start.slice(5)]), to = getDate(data?.[end.slice(5)]) ?? from;
      return {file, from, to};
    });
    if (!rows.length) { this.container.createEl("p",{text:"当前视图没有记录。"}); return; }
    let first = Infinity, last = -Infinity;
    for (const {from,to} of rows) if (from && to) {first = Math.min(first,toTime(from)); last = Math.max(last,toTime(to));}
    const chart = this.container.createDiv({cls:"wolai-timeline"});
    for (const {file,from,to} of rows) {
      const row = chart.createDiv({cls:"wolai-timeline-row"});
      const link = row.createEl("a",{text:file.basename,cls:"internal-link",href:file.path});
      link.onclick = event => { event.preventDefault(); void this.app.workspace.getLeaf(event.ctrlKey || event.metaKey).openFile(file); };
      row.createEl("span",{text:from && to ? from === to ? from : from + " → " + to : "未设日期",cls:"wolai-timeline-dates"});
      const track = row.createDiv({cls:"wolai-timeline-track"});
      if (from && to) {
        const length = Math.max(1,last-first);
        const bar = track.createDiv({cls:"wolai-timeline-bar"});
        bar.style.left = (100*(toTime(from)-first)/length) + "%";
        bar.style.width = (100*Math.max(0,toTime(to)-toTime(from))/length) + "%";
      }
    }
  }
}
