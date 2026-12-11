import { connectHost } from "@openchamber/sdk";
import { applyHostReady } from "@openchamber/sdk/ui";

const VERSION = "0.1.0";
const REPO_URL = "https://github.com/pennytir/Chamber-Knowledge";
const BMC_URL = "https://buymeacoffee.com/pennydoescode";
const BRAIN_SVG = `<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M60 16 C52 6 36 6 28 17 C15 19 8 33 14 44 C6 54 11 69 23 73 C25 86 38 94 49 89 C52 96 55 100 60 102"/><path d="M60 16 C68 6 84 6 92 17 C105 19 112 33 106 44 C114 54 109 69 97 73 C95 86 82 94 71 89 C68 96 65 100 60 102"/><path d="M60 16 L60 102"/><path d="M28 30 C34 26 40 30 39 37 C38 44 31 45 27 41"/><path d="M22 58 C28 54 35 58 34 65 C33 71 27 72 24 69"/><path d="M92 30 C86 26 80 30 81 37 C82 44 89 45 93 41"/><path d="M98 58 C92 54 85 58 86 65 C87 71 93 72 96 69"/></svg>`;
const PALETTE = ["#e11d48", "#ea580c", "#ca8a04", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777"];

type Entry = { id: number; title: string; tags: string[] };
type Category = { name: string; rule: string };

const host = connectHost();
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

let entries: Entry[] = [];
let tagColors: Record<string, string> = {};
let categories: Category[] = [];
let editingId: number | null = null;
let minimized = false;
let chatHistory: { role: string; content: string }[] = [];

async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await host.serviceRequest({ method, path, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) } as any);
  const text = typeof (res as any).body === "string" ? (res as any).body : new TextDecoder().decode((res as any).body ?? new Uint8Array());
  if ((res as any).status >= 400) throw new Error(`${method} ${path}: ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

function parseEntries(text: string): Entry[] {
  const out: Entry[] = [];
  for (const m of text.matchAll(/- \*\*(.+?)\*\* \(ID: (\d+)\)(?: \[([^\]]*)\])?/g)) {
    out.push({ title: m[1], id: Number(m[2]), tags: (m[3] ?? "").split(",").map((t) => t.trim()).filter(Boolean) });
  }
  return out;
}

function colorFor(tag: string): string {
  if (tagColors[tag]) return tagColors[tag];
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// ---------- DOM ----------
const full = el("div"); full.id = "full";
const minimizedWrap = el("div"); minimizedWrap.id = "minimized"; minimizedWrap.hidden = true;
const circleBtn = el("button"); circleBtn.id = "circleBtn"; circleBtn.title = "Open Chamber Knowledge";
circleBtn.innerHTML = BRAIN_SVG;
const circleLabel = el("span", "muted", "Chamber Knowledge");
minimizedWrap.append(circleBtn, circleLabel);

const header = el("header", "top");
const brainIcon = el("span", "brain"); brainIcon.innerHTML = BRAIN_SVG;
const title = el("h1", undefined, "Chamber Knowledge");
const dot = el("span", "dot"); dot.title = "Sync status";
const starBtn = el("a", "star-btn", "☆ Star") as HTMLAnchorElement;
starBtn.href = REPO_URL; starBtn.target = "_blank"; starBtn.rel = "noreferrer";
const starCount = el("span", undefined, "");
starBtn.append(" ", starCount);
const popoutBtn = el("button", undefined, "Pop out");
const minimizeBtn = el("button", undefined, "–");
minimizeBtn.title = "Minimize";
header.append(brainIcon, title, dot, el("span", "spacer"), starBtn, popoutBtn, minimizeBtn);

const kpSection = el("section");
const kpHead = el("h2", undefined, "Key points");
const kpSpacer = el("span", "spacer");
const kpRefresh = el("button", undefined, "Refresh");
kpHead.append(kpSpacer, kpRefresh);
const kpList = el("ul"); kpList.id = "keypoints";
const kpEmpty = el("p", "muted", "No key points yet. Refresh generates them with your small model.");
kpSection.append(kpHead, kpList, kpEmpty);

const searchSection = el("section");
const searchHead = el("h2", undefined, "Search (RAG)");
const searchRow = el("div", "row");
const qInput = el("input", "grow") as HTMLInputElement; qInput.placeholder = "Semantic search your knowledge…";
const modeSel = el("select") as HTMLSelectElement;
modeSel.append(new Option("Semantic", "semantic"), new Option("Keyword", "text"));
const searchBtn = el("button", undefined, "Search");
searchRow.append(qInput, modeSel, searchBtn);
const searchOut = el("pre", "raw"); searchOut.hidden = true;
searchSection.append(searchHead, searchRow, searchOut);

const entriesSection = el("section");
const entriesHead = el("h2");
const entriesTitle = el("span", undefined, "Entries");
const entriesCount = el("span", "muted", "");
const entriesSpacer = el("span", "spacer");
const newBtn = el("button", undefined, "New");
entriesHead.append(entriesTitle, entriesCount, entriesSpacer, newBtn);
const entriesList = el("ul", "entries");
const addForm = el("form", "stack") as HTMLFormElement;
const fTitle = el("input") as HTMLInputElement; fTitle.placeholder = "Title"; fTitle.required = true;
const fContent = el("textarea") as HTMLTextAreaElement; fContent.placeholder = "Knowledge content…"; fContent.required = true;
const fTags = el("input") as HTMLInputElement; fTags.placeholder = "tags, comma separated";
const fAuto = el("label", "check") as HTMLLabelElement;
const autoCheck = el("input") as HTMLInputElement; autoCheck.type = "checkbox"; autoCheck.checked = true;
fAuto.append(autoCheck, document.createTextNode("Auto-categorize with small model rules"));
const fSubmit = el("button", undefined, "Store entry");
addForm.append(fTitle, fContent, fTags, fAuto, fSubmit);
entriesSection.append(entriesHead, entriesList, addForm);

const catSection = el("section");
const catHead = el("h2", undefined, "Categories & tag colors");
const catEditor = el("div");
const catAdd = el("button", undefined, "Add category");
const catSave = el("button", undefined, "Save rules");
const catRow = el("div", "row wrap");
catRow.append(catAdd, catSave);
const catHint = el("p", "muted", "Rules are read by your small model when auto-categorizing new entries. Click a tag color dot to customize it.");
const tagColorsWrap = el("div"); tagColorsWrap.id = "tagColors";
catSection.append(catHead, catEditor, catRow, catHint, tagColorsWrap);

const chatSection = el("section");
const chatHead = el("h2", undefined, "Ask your knowledge");
const chatLog = el("div"); chatLog.id = "chatLog";
const chatForm = el("form", "row") as HTMLFormElement;
const chatInput = el("input", "grow") as HTMLInputElement; chatInput.placeholder = "Ask… (searches knowledge first, then your small model answers)";
const chatSend = el("button", undefined, "Send");
chatForm.append(chatInput, chatSend);
chatSection.append(chatHead, chatLog, chatForm);

const footer = el("footer", "bottom");
const ghLink = el("a", undefined, "github.com/pennytir/Chamber-Knowledge") as HTMLAnchorElement;
ghLink.href = REPO_URL;
const verSpan = el("span", "muted", `v${VERSION}`);
const bmcLink = el("a", "bmc", "Buy me a coffee") as HTMLAnchorElement;
bmcLink.href = BMC_URL;
footer.append(ghLink, verSpan, el("span", "spacer"), bmcLink);

full.append(header, kpSection, searchSection, entriesSection, catSection, chatSection, footer);
document.body.append(full, minimizedWrap);

// ---------- rendering ----------
function tagChip(tag: string): HTMLElement {
  const chip = el("span", "tag-chip");
  chip.style.setProperty("--tag-color", colorFor(tag));
  chip.append(document.createTextNode(tag));
  const picker = el("input") as HTMLInputElement;
  picker.type = "color"; picker.value = colorFor(tag); picker.title = `Color for #${tag}`;
  picker.addEventListener("input", async () => {
    tagColors[tag] = picker.value;
    await host.storage.set("tagColors", tagColors);
    renderEntries(); renderTagColors();
  });
  chip.append(picker);
  return chip;
}

function renderEntries(): void {
  entriesList.replaceChildren();
  entriesCount.textContent = entries.length ? `(${entries.length})` : "";
  for (const entry of entries) {
    const li = el("li");
    const titleRow = el("div");
    titleRow.append(el("span", "entry-title", entry.title));
    if (entry.tags.length) {
      const tags = el("span", "tags");
      for (const t of entry.tags) tags.append(tagChip(t));
      titleRow.append(tags);
    }
    const actions = el("div", "entry-actions");
    const editBtn = el("button", undefined, "Edit");
    const delBtn = el("button", undefined, "Delete");
    editBtn.addEventListener("click", () => void startEdit(entry.id));
    delBtn.addEventListener("click", async () => {
      if (!delBtn.classList.contains("danger-armed")) {
        delBtn.classList.add("danger-armed"); delBtn.textContent = "Confirm?";
        setTimeout(() => { delBtn.classList.remove("danger-armed"); delBtn.textContent = "Delete"; }, 3000);
        return;
      }
      await api("DELETE", `/pk/entries/${entry.id}`);
      await loadEntries(false);
      await host.toast({ kind: "success", message: "Deleted entry" }).catch(() => {});
    });
    actions.append(editBtn, delBtn);
    li.append(titleRow, actions);
    entriesList.append(li);
  }
  renderTagColors();
}

function renderTagColors(): void {
  const all = new Set<string>();
  for (const e of entries) for (const t of e.tags) all.add(t);
  tagColorsWrap.replaceChildren();
  for (const t of [...all].sort()) tagColorsWrap.append(tagChip(t));
}

function renderCategories(): void {
  catEditor.replaceChildren();
  categories.forEach((cat, i) => {
    const row = el("div", "cat-row");
    const name = el("input") as HTMLInputElement; name.value = cat.name; name.placeholder = "category";
    const rule = el("input") as HTMLInputElement; rule.value = cat.rule; rule.placeholder = "rule: when content mentions…";
    const remove = el("button", undefined, "×");
    name.addEventListener("input", () => { categories[i].name = name.value; });
    rule.addEventListener("input", () => { categories[i].rule = rule.value; });
    remove.addEventListener("click", () => { categories.splice(i, 1); renderCategories(); });
    row.append(name, rule, remove);
    catEditor.append(row);
  });
}

async function saveCategories(): Promise<void> {
  categories = categories.filter((c) => c.name.trim());
  await host.storage.set("categories", categories);
  await api("POST", "/pk/rules", { categories, tagColors }).catch(() => {});
}

// ---------- small model helpers ----------
async function categorize(titleText: string, content: string): Promise<string[]> {
  const usable = categories.filter((c) => c.name.trim());
  if (!usable.length) return [];
  const rules = usable.map((c) => `- ${c.name}: ${c.rule}`).join("\n");
  const { text } = await host.generate({
    system: "You assign categories. Reply with only comma-separated category names from the list, or nothing.",
    prompt: `Categories and rules:\n${rules}\n\nEntry title: ${titleText}\nEntry content:\n${content.slice(0, 2500)}\n\nMatching category names:`,
    maxOutputTokens: 60,
  });
  const wanted = text.toLowerCase();
  return usable.filter((c) => wanted.includes(c.name.toLowerCase())).map((c) => `cat:${c.name.trim()}`);
}

async function refreshKeyPoints(force: boolean): Promise<void> {
  if (!entries.length) { kpList.replaceChildren(); kpEmpty.hidden = false; return; }
  const fingerprint = `${entries.length}:${entries[0]?.id ?? 0}:${entries[entries.length - 1]?.id ?? 0}`;
  const cached = (await host.storage.get("keyPoints")) as { text: string; fingerprint: string } | undefined;
  if (!force && cached?.fingerprint === fingerprint && cached.text) {
    kpList.replaceChildren(...cached.text.split("\n").map((l) => el("li", undefined, l.replace(/^[-•\s]+/, ""))));
    kpEmpty.hidden = true;
    return;
  }
  const digestSource = entries.slice(0, 30).map((e) => `- ${e.title} [${e.tags.join(", ")}]`).join("\n");
  const { text } = await host.generate({
    system: "Write up to 5 short key-point bullets summarizing a knowledge base. One line each, no preamble.",
    prompt: `Knowledge entries:\n${digestSource}`,
    maxOutputTokens: 300,
  });
  await host.storage.set("keyPoints", { text, fingerprint });
  kpList.replaceChildren(...text.split("\n").filter(Boolean).map((l) => el("li", undefined, l.replace(/^[-•\s]+/, ""))));
  kpEmpty.hidden = text.trim().length === 0;
}

// ---------- loading ----------
async function loadEntries(withKeyPoints = true): Promise<void> {
  const { text } = await api<{ text: string }>("GET", "/pk/entries?limit=100");
  entries = parseEntries(text);
  renderEntries();
  if (withKeyPoints) await refreshKeyPoints(false).catch(() => {});
}

function parseEntryText(text: string): { title: string; tags: string[]; content: string } {
  const titleMatch = /^# (.+)$/m.exec(text);
  const tagsMatch = /\*\*Tags:\*\* (.+)$/m.exec(text);
  const content = text.includes("---") ? text.slice(text.indexOf("---") + 3).trim() : text;
  return {
    title: titleMatch?.[1]?.trim() ?? "",
    tags: (tagsMatch?.[1] ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    content,
  };
}

async function startEdit(id: number): Promise<void> {
  const { text } = await api<{ text: string }>("GET", `/pk/entries/${id}`);
  const parsed = parseEntryText(text);
  editingId = id;
  fTitle.value = parsed.title;
  fContent.value = parsed.content;
  fTags.value = parsed.tags.join(", ");
  fSubmit.textContent = "Save changes";
  fTitle.focus();
}

function resetForm(): void {
  editingId = null;
  addForm.reset();
  autoCheck.checked = true;
  fSubmit.textContent = "Store entry";
}

// ---------- events ----------
addForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const tags = fTags.value.split(",").map((t) => t.trim()).filter(Boolean);
  try {
    if (editingId !== null) {
      await api("PATCH", `/pk/entries/${editingId}`, { title: fTitle.value.trim(), content: fContent.value.trim(), tags });
      await host.toast({ kind: "success", message: "Entry updated" }).catch(() => {});
    } else {
      let finalTags = tags;
      if (autoCheck.checked) {
        const cats = await categorize(fTitle.value, fContent.value).catch(() => [] as string[]);
        finalTags = [...new Set([...tags, ...cats])];
      }
      await api("POST", "/pk/entries", { title: fTitle.value.trim(), content: fContent.value.trim(), tags: finalTags });
      await host.toast({ kind: "success", message: "Entry stored" }).catch(() => {});
    }
    resetForm();
    await loadEntries(false);
  } catch (e) {
    await host.toast({ kind: "error", message: e instanceof Error ? e.message : String(e) }).catch(() => {});
  }
});

newBtn.addEventListener("click", () => { resetForm(); fTitle.focus(); });

async function runSearch(): Promise<void> {
  const query = qInput.value.trim();
  if (!query) return;
  searchOut.hidden = false; searchOut.textContent = "Searching…";
  try {
    const { text } = await api<{ text: string }>("POST", "/pk/search", { query, mode: modeSel.value, limit: 8 });
    searchOut.textContent = text;
  } catch (e) {
    searchOut.textContent = e instanceof Error ? e.message : String(e);
  }
}
searchBtn.addEventListener("click", () => void runSearch());
qInput.addEventListener("keydown", (e) => { if (e.key === "Enter") void runSearch(); });

kpRefresh.addEventListener("click", () => void refreshKeyPoints(true).catch((e) => void host.toast({ kind: "error", message: String(e) }).catch(() => {})));

catAdd.addEventListener("click", () => { categories.push({ name: "", rule: "" }); renderCategories(); });
catSave.addEventListener("click", async () => {
  await saveCategories();
  await host.toast({ kind: "success", message: "Category rules saved" }).catch(() => {});
});

function bubble(role: string, content: string): HTMLElement {
  const b = el("div", `bubble ${role}`, content);
  if (role === "assistant") {
    const save = el("button", "save-btn", "Save as knowledge");
    save.addEventListener("click", async () => {
      const firstUser = [...chatHistory].reverse().find((m) => m.role === "user");
      await api("POST", "/pk/entries", {
        title: (firstUser?.content ?? "Chat insight").slice(0, 80),
        content,
        tags: ["chat"],
      });
      save.textContent = "Saved";
      await loadEntries(false);
    });
    b.append(el("br"), save);
  }
  chatLog.append(b);
  chatLog.scrollTop = chatLog.scrollHeight;
  return b;
}

chatForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const question = chatInput.value.trim();
  if (!question) return;
  chatInput.value = "";
  bubble("user", question);
  chatHistory.push({ role: "user", content: question });
  const status = bubble("assistant", "Searching knowledge…");
  try {
    const { text: context } = await api<{ text: string }>("POST", "/pk/search", { query: question, mode: "semantic", limit: 5 }).catch(() => ({ text: "" }));
    status.textContent = "Thinking…";
    const history = chatHistory.slice(-6).map((m) => `${m.role}: ${m.content.slice(0, 500)}`).join("\n");
    const { text } = await host.generate({
      system: "Answer questions using the knowledge context. Say when the context does not cover it. Be concise.",
      prompt: `Knowledge context:\n${context.slice(0, 4000)}\n\nRecent conversation:\n${history}\n\nQuestion: ${question}`,
      maxOutputTokens: 600,
    });
    status.replaceChildren(document.createTextNode(text));
    const save = el("button", "save-btn", "Save as knowledge");
    save.addEventListener("click", async () => {
      await api("POST", "/pk/entries", { title: question.slice(0, 80), content: text, tags: ["chat"] });
      save.textContent = "Saved";
      await loadEntries(false);
    });
    status.append(el("br"), save);
    chatHistory.push({ role: "assistant", content: text });
  } catch (e) {
    status.textContent = e instanceof Error ? e.message : String(e);
  }
});

// ---------- minimize / popout / links ----------
function applyMinimized(): void {
  full.hidden = minimized;
  minimizedWrap.hidden = !minimized;
}
async function setMinimized(next: boolean): Promise<void> {
  minimized = next;
  applyMinimized();
  await host.storage.set("minimized", minimized).catch(() => {});
}
minimizeBtn.addEventListener("click", () => void setMinimized(true));
circleBtn.addEventListener("click", () => void setMinimized(false));
popoutBtn.addEventListener("click", async () => {
  try {
    await host.openSurface("plugin:chamber-knowledge");
  } catch {
    await host.toast({ kind: "info", message: "Open the full page from Extension pages in the sidebar" }).catch(() => {});
  }
});
for (const link of [ghLink, bmcLink]) {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    void host.openUrl(link.href).catch(() => window.open(link.href, "_blank"));
  });
}
starBtn.addEventListener("click", async (e) => {
  e.preventDefault();
  await host.openUrl(REPO_URL).catch(() => window.open(REPO_URL, "_blank"));
});
async function loadStarCount(): Promise<void> {
  try {
    const res = await fetch("https://api.github.com/repos/pennytir/Chamber-Knowledge", { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const data = await res.json() as { stargazers_count?: number };
    if (typeof data.stargazers_count === "number") starCount.textContent = String(data.stargazers_count);
  } catch { /* offline */ }
}

// ---------- sync pulse ----------
let lastTotal: number | null = null;
async function pollStatus(): Promise<void> {
  try {
    const s = await api<{ busy: boolean; total: number | null; lastChangeAt: number | null }>("GET", "/pk/status");
    const recentChange = s.lastChangeAt !== null && Date.now() - s.lastChangeAt < 6000;
    const pulsing = s.busy || recentChange;
    circleBtn.classList.toggle("pulsing", pulsing);
    dot.classList.toggle("pulsing", pulsing);
    if (s.total !== null && s.total !== lastTotal) {
      lastTotal = s.total;
      await host.setBadge(s.total).catch(() => {});
      if (!minimized) await loadEntries(false).catch(() => {});
    }
  } catch { /* service starting */ }
}

// ---------- init ----------
host.onReady(async (ctx) => {
  applyHostReady(ctx, document.documentElement);
});
void (async () => {
  try {
    tagColors = ((await host.storage.get("tagColors")) as Record<string, string> | undefined) ?? {};
    categories = ((await host.storage.get("categories")) as Category[] | undefined) ?? [];
    minimized = ((await host.storage.get("minimized")) as boolean | undefined) ?? false;
  } catch { /* host storage unavailable outside OpenChamber */ }
  applyMinimized();
  renderCategories();
  await loadEntries().catch(() => {});
  void loadStarCount();
  await pollStatus();
  setInterval(() => void pollStatus(), 4000);
})();

