import * as db from "./src/db.js";
import { parseExportFiles } from "./src/providers.js";
import { readZip } from "./src/zip.js";
import { searchConversations, highlightParts, tokenize } from "./src/search.js";
import {
  conversationToMarkdown, conversationToJSON, convsToZipBytes,
  downloadText, downloadBytes, safeFilename,
} from "./src/exporter.js";
import * as license from "./src/license.js";
import { sampleConversations, samplePrompts } from "./src/sample.js";
import { fmtDate, fmtRelative, fmtNumber, $, $$, el, providerLabel, extractVariables } from "./src/util.js";

const state = {
  convs: [],
  folders: [],
  prompts: [],
  entitlement: { ...license.PLANS.free, license: null },
  view: "library",
  filter: { kind: "all" },
  query: "",
  sort: "relevance",
  selectedId: null,
  deleteArmed: false,
  clearArmed: false,
  ready: false,
};

let toastTimer = null;

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

function showModal(text) {
  $("#modal-text").textContent = text || "";
  $("#modal").hidden = false;
}
function closeModal() { $("#modal").hidden = true; }

/* ============================== data ============================== */

async function loadAll() {
  const [convs, folders, prompts, entitlement] = await Promise.all([
    db.getAllConversations(), db.listFolders(), db.listPrompts(), license.getEntitlement(),
  ]);
  state.convs = convs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  state.folders = folders;
  state.prompts = prompts;
  state.entitlement = entitlement;
}

function filteredResults() {
  const f = state.filter;
  const opts = {
    provider: f.kind === "provider" ? f.provider : "all",
    folderId: f.kind === "folder" ? f.folderId : null,
    starred: f.kind === "starred",
    sort: state.query.trim() ? state.sort : (state.sort === "relevance" ? "newest" : state.sort),
  };
  return searchConversations(state.convs, state.query, opts);
}

function folderName(id) {
  const f = state.folders.find((x) => x.id === id);
  return f ? f.name : "";
}

/* ============================== render ============================== */

function render() {
  renderTopbar();
  renderSidebar();
  for (const v of ["library", "reader", "import", "prompts", "settings"]) {
    $("#view-" + v).hidden = state.view !== v;
  }
  if (state.view === "library") renderLibrary();
  else if (state.view === "reader") renderReader();
  else if (state.view === "prompts") renderPrompts();
  else if (state.view === "import") renderImportResult();
  else if (state.view === "settings") renderSettings();
  $("#view-library").scrollTop = 0;
}

function renderTopbar() {
  const pill = $("#plan-pill");
  const pro = state.entitlement.id === "pro";
  pill.textContent = pro ? "Pro" : "Free";
  pill.classList.toggle("pro", pro);
}

function renderSidebar() {
  const total = state.convs.length;
  const starred = state.convs.filter((c) => c.starred).length;
  $("#count-all").textContent = fmtNumber(total);
  $("#count-starred").textContent = fmtNumber(starred);
  $("#count-prompts").textContent = fmtNumber(state.prompts.length);

  const isLib = state.view === "library";
  $("#nav-all").classList.toggle("active", isLib && state.filter.kind === "all");
  $("#nav-starred").classList.toggle("active", isLib && state.filter.kind === "starred");
  $("#nav-prompts").classList.toggle("active", state.view === "prompts");
  $("#nav-import").classList.toggle("active", state.view === "import");
  $("#nav-settings").classList.toggle("active", state.view === "settings");

  // folders
  const fl = $("#folders-list");
  fl.replaceChildren();
  for (const f of state.folders) {
    const count = state.convs.filter((c) => c.folderId === f.id).length;
    const btn = el("button", { class: "nav-item", type: "button", "data-folder": f.id },
      [el("span", { text: f.name }), el("span", { class: "count", text: String(count) })]);
    btn.classList.toggle("active", isLib && state.filter.kind === "folder" && state.filter.folderId === f.id);
    btn.addEventListener("click", () => { state.filter = { kind: "folder", folderId: f.id }; state.view = "library"; render(); });
    const del = el("button", { class: "folder-del", type: "button", title: "Delete folder", "aria-label": "Delete folder " + f.name, text: "✕" });
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      await db.deleteFolder(f.id);
      if (state.filter.kind === "folder" && state.filter.folderId === f.id) state.filter = { kind: "all" };
      await loadAll(); render();
      toast("Folder deleted (chats were kept)");
    });
    fl.appendChild(el("div", { class: "folder-row" }, [btn, del]));
  }

  // provider chips
  const pf = $("#provider-filters");
  pf.replaceChildren();
  const byProvider = {};
  for (const c of state.convs) byProvider[c.provider] = (byProvider[c.provider] || 0) + 1;
  const providers = Object.keys(byProvider).sort((a, b) => byProvider[b] - byProvider[a]);
  const allChip = el("button", { class: "chip", type: "button", "data-provider": "all" }, [document.createTextNode("All")]);
  allChip.classList.toggle("active", !(isLib && state.filter.kind === "provider"));
  allChip.addEventListener("click", () => { state.filter = { kind: "all" }; state.view = "library"; render(); });
  pf.appendChild(allChip);
  for (const p of providers) {
    const chip = el("button", { class: "chip", type: "button", "data-provider": p }, [
      document.createTextNode(providerLabel(p)), el("span", { class: "count", text: String(byProvider[p]) }),
    ]);
    chip.classList.toggle("active", isLib && state.filter.kind === "provider" && state.filter.provider === p);
    chip.addEventListener("click", () => { state.filter = { kind: "provider", provider: p }; state.view = "library"; render(); });
    pf.appendChild(chip);
  }
}

function appendHighlighted(parent, text, terms) {
  for (const part of highlightParts(text, terms)) {
    if (part.hit) parent.appendChild(el("mark", { text: part.text }));
    else parent.appendChild(document.createTextNode(part.text));
  }
}

function headingForFilter() {
  const f = state.filter;
  if (f.kind === "starred") return "Starred";
  if (f.kind === "folder") return folderName(f.folderId) || "Folder";
  if (f.kind === "provider") return providerLabel(f.provider);
  return "All chats";
}

function renderLibrary() {
  $("#library-heading").textContent = headingForFilter();
  const terms = tokenize(state.query);
  const results = filteredResults();
  const list = $("#conv-list");
  const empty = $("#empty-state");
  list.replaceChildren();

  if (!state.convs.length) {
    // whole vault empty → first-run empty state
    empty.hidden = false;
    $("#empty-title").textContent = "Your vault is empty";
    $("#empty-text").textContent = "Import your ChatGPT or Claude data export to turn years of conversations into one searchable, permanent local archive.";
    $("#btn-empty-import").hidden = false;
    $("#btn-load-sample").hidden = false;
    $("#result-count").textContent = "";
    return;
  }
  empty.hidden = results.length > 0;
  if (!results.length) {
    $("#empty-title").textContent = "No conversations match";
    $("#empty-text").textContent = terms.length ? `Nothing found for “${state.query.trim()}”. Try a shorter word, or switch the provider / folder filter.` : "This view has no conversations yet.";
    $("#btn-empty-import").hidden = true;
    $("#btn-load-sample").hidden = true;
  }
  $("#result-count").textContent = terms.length
    ? `${fmtNumber(results.length)} of ${fmtNumber(state.convs.length)} conversations · ${terms.length} search term${terms.length > 1 ? "s" : ""}`
    : `${fmtNumber(results.length)} conversation${results.length === 1 ? "" : "s"}`;

  for (const r of results) {
    const c = r.conversation;
    const row = el("article", { class: "conv-row", tabindex: "0", "data-id": c.id, role: "button", "aria-label": c.title });
    const main = el("div", { class: "conv-main" });
    const top = el("div", { class: "conv-top" });
    top.appendChild(el("span", { class: "chip chip-" + (["chatgpt", "claude"].includes(c.provider) ? c.provider : "other"), text: providerLabel(c.provider) }));
    const title = el("span", { class: "conv-title" });
    appendHighlighted(title, c.title, terms);
    top.appendChild(title);
    const meta = el("div", { class: "conv-meta" }, [
      el("span", { text: fmtDate(c.updatedAt) }),
      el("span", { text: `${fmtNumber(c.messageCount)} messages` }),
      c.folderId ? el("span", { text: "📁 " + folderName(c.folderId) }) : null,
    ].filter(Boolean));
    main.appendChild(top);
    main.appendChild(meta);
    if (r.matches && r.matches.length) {
      const sn = el("p", { class: "conv-snippet" });
      appendHighlighted(sn, r.matches[0].snippet, terms);
      main.appendChild(sn);
    }
    const side = el("div", { class: "conv-side" });
    const star = el("button", { class: "star-btn" + (c.starred ? " on" : ""), type: "button", "aria-label": c.starred ? "Unstar" : "Star", title: c.starred ? "Unstar" : "Star", text: c.starred ? "★" : "☆" });
    star.addEventListener("click", async (e) => { e.stopPropagation(); await db.patchConversation(c.id, { starred: !c.starred }); await loadAll(); render(); });
    side.appendChild(star);
    row.appendChild(main);
    row.appendChild(side);
    row.addEventListener("click", () => openReader(c.id));
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openReader(c.id); } });
    list.appendChild(row);
  }
}

function openReader(id) {
  state.selectedId = id;
  state.view = "reader";
  state.deleteArmed = false;
  render();
  window.scrollTo({ top: 0 });
}

function renderReader() {
  const c = state.convs.find((x) => x.id === state.selectedId);
  if (!c) { state.view = "library"; render(); return; }
  const terms = tokenize(state.query);
  $("#reader-title").textContent = c.title;
  $("#reader-provider").textContent = providerLabel(c.provider);
  $("#reader-provider").className = "chip chip-" + (["chatgpt", "claude"].includes(c.provider) ? c.provider : "other");
  $("#reader-meta").textContent = `${fmtDate(c.createdAt)} · ${fmtNumber(c.messageCount)} messages · ${fmtNumber(c.wordCount)} words${c.folderId ? " · 📁 " + folderName(c.folderId) : ""}`;

  const starBtn = $("#btn-reader-star");
  starBtn.textContent = c.starred ? "★ Starred" : "☆ Star";
  starBtn.setAttribute("aria-pressed", c.starred ? "true" : "false");

  const sel = $("#reader-folder-select");
  sel.replaceChildren();
  sel.appendChild(el("option", { value: "", text: "No folder" }));
  for (const f of state.folders) sel.appendChild(el("option", { value: f.id, text: f.name }));
  sel.value = c.folderId || "";

  const delBtn = $("#btn-delete");
  delBtn.textContent = state.deleteArmed ? "Click again to delete" : "Delete";

  const box = $("#reader-messages");
  box.replaceChildren();
  for (const m of c.messages) {
    const msg = el("div", { class: "msg " + m.role });
    const head = el("div", { class: "msg-head" });
    head.appendChild(el("span", { class: "msg-role", text: m.role }));
    if (m.createdAt) head.appendChild(el("span", { class: "msg-time", text: fmtDate(m.createdAt) }));
    msg.appendChild(head);
    const text = el("div", { class: "msg-text" });
    appendHighlighted(text, m.text, terms);
    msg.appendChild(text);
    box.appendChild(msg);
  }
}

/* ============================== import ============================== */

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const collected = [];
  const errors = [];
  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      const head = new Uint8Array(buf.slice(0, 4));
      const isZip = head[0] === 0x50 && head[1] === 0x4b;
      if (isZip) {
        const entries = await readZip(buf);
        for (const [name, bytes] of entries) collected.push({ name: name, bytes: bytes });
      } else {
        collected.push({ name: file.name, bytes: new Uint8Array(buf) });
      }
    } catch (e) {
      errors.push(`${file.name}: ${e.message || e}`);
    }
  }
  let parsed;
  try {
    parsed = parseExportFiles(collected);
  } catch (e) {
    showImportResult({ ok: false, errors: errors.concat([e.message || String(e)]), parsed: null, imported: null });
    toast("Could not read that file");
    return;
  }
  errors.push(...(parsed.warnings || []));

  // Enforce the free-plan conversation cap (updates of existing chats don't count).
  const existing = new Set(state.convs.map((c) => c.id));
  const fresh = parsed.conversations.filter((c) => !existing.has(c.id));
  const limit = state.entitlement.maxConversations;
  const room = Math.max(0, limit - state.convs.length);
  let toImport = parsed.conversations;
  let capped = false;
  if (fresh.length > room) {
    capped = true;
    const freshAllowed = new Set(fresh.slice(0, room).map((c) => c.id));
    toImport = parsed.conversations.filter((c) => existing.has(c.id) || freshAllowed.has(c.id));
  }
  let result = { created: 0, updated: 0 };
  if (toImport.length) result = await db.putConversations(toImport);

  await loadAll();
  showImportResult({ ok: true, errors, parsed, imported: result, capped, room, limit });
  state.view = "import";
  render();
  toast(result.created + result.updated > 0 ? `Imported ${result.created + result.updated} conversation${result.created + result.updated === 1 ? "" : "s"}` : "Nothing imported");
}

let lastImport = null;

function showImportResult(info) {
  lastImport = info;
  state.view = "import";
  renderImportResult();
}

function renderImportResult() {
  const box = $("#import-result");
  if (!lastImport) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren();
  const info = lastImport;
  if (!info.ok) {
    box.appendChild(el("h3", { class: "err", text: "Import failed" }));
    const ul = el("ul", {});
    for (const e of info.errors || []) ul.appendChild(el("li", { class: "err", text: e }));
    box.appendChild(ul);
    return;
  }
  const p = info.parsed;
  box.appendChild(el("h3", { text: "Import complete" }));
  const summary = el("p", { class: "sub" }, [
    `${info.imported.created} new · ${info.imported.updated} updated · ${p.skipped || 0} skipped (empty)` +
    (info.capped ? ` · free-plan limit: ${info.limit} conversations` : ""),
  ]);
  box.appendChild(summary);
  const ul = el("ul", {});
  for (const s of p.sources || []) ul.appendChild(el("li", { text: `${s.file} — ${s.format} format, ${s.count} conversation${s.count === 1 ? "" : "s"}` }));
  box.appendChild(ul);
  if (info.errors.length) {
    const eu = el("ul", {});
    for (const e of info.errors) eu.appendChild(el("li", { class: "warn", text: e }));
    box.appendChild(eu);
  }
  if (info.capped) {
    box.appendChild(el("p", { class: "tiny", text: "Free plan stores up to " + info.limit + " conversations. Oldest imports are kept; upgrade to Pro to import everything." }));
  }
  const actions = el("div", { class: "btn-row" });
  const viewBtn = el("button", { class: "btn primary small", type: "button", text: "View conversations" });
  viewBtn.addEventListener("click", () => { state.view = "library"; state.filter = { kind: "all" }; render(); });
  actions.appendChild(viewBtn);
  if (info.capped) {
    const up = el("button", { class: "btn small", type: "button", text: "See Pro" });
    up.addEventListener("click", () => showModal("You reached the Free plan limit of " + info.limit + " conversations."));
    actions.appendChild(up);
  }
  box.appendChild(actions);
}

async function loadSample() {
  const existing = new Set(state.convs.map((c) => c.id));
  const fresh = sampleConversations.filter((c) => !existing.has(c.id));
  const room = Math.max(0, state.entitlement.maxConversations - state.convs.length);
  if (fresh.length > room) { showModal(`The Free plan stores up to ${state.entitlement.maxConversations} conversations.`); return; }
  await db.putConversations(fresh);
  for (const p of samplePrompts) {
    if (!state.prompts.find((x) => x.id === p.id)) {
      if (state.prompts.length >= state.entitlement.maxPrompts) break;
      await db.savePrompt(p);
    }
  }
  await loadAll();
  state.view = "library";
  state.filter = { kind: "all" };
  render();
  toast("Sample conversations loaded");
}

/* ============================== prompts ============================== */

function renderPrompts() {
  const list = $("#prompt-list");
  list.replaceChildren();
  if (!state.prompts.length) {
    list.appendChild(el("p", { class: "sub", text: "No prompts yet. Save one above — try adding {{variables}} for the parts you change each time." }));
    return;
  }
  for (const p of state.prompts) {
    const item = el("div", { class: "prompt-item", "data-id": p.id });
    const head = el("div", { class: "prompt-item-head" });
    head.appendChild(el("strong", { text: p.title || "Untitled prompt" }));
    for (const v of extractVariables(p.body)) head.appendChild(el("span", { class: "var-chip", text: "{{" + v + "}}" }));
    const actions = el("div", { class: "btn-row" });
    const copy = el("button", { class: "btn small", type: "button", text: "Copy" });
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(p.body); toast("Prompt copied"); }
      catch (e) { toast("Copy blocked by browser — select the text instead"); }
    });
    const del = el("button", { class: "btn small danger", type: "button", text: "Delete" });
    del.addEventListener("click", async () => { await db.deletePrompt(p.id); await loadAll(); render(); toast("Prompt deleted"); });
    actions.appendChild(copy); actions.appendChild(del);
    head.appendChild(actions);
    item.appendChild(head);
    item.appendChild(el("pre", { class: "prompt-body", text: p.body }));
    list.appendChild(item);
  }
}

/* ============================== settings ============================== */

function renderSettings() {
  const e = state.entitlement;
  const pro = e.id === "pro";
  $("#plan-status").textContent = pro
    ? `Pro — active${e.license && e.license.activatedAt ? " since " + fmtDate(e.license.activatedAt) : ""}. Unlimited conversations, folders, prompts and ZIP export.`
    : `Free — up to ${license.PLANS.free.maxConversations} conversations, ${license.PLANS.free.maxFolders} folders and ${license.PLANS.free.maxPrompts} prompts.`;
  $("#btn-deactivate").hidden = !pro;
  $("#stat-conversations").textContent = fmtNumber(state.convs.length);
  $("#stat-messages").textContent = fmtNumber(state.convs.reduce((n, c) => n + (c.messageCount || 0), 0));
  $("#stat-storage").textContent = "…";
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then((est) => {
      const mb = (est.usage || 0) / (1024 * 1024);
      $("#stat-storage").textContent = mb < 1 ? `${Math.max(1, Math.round(mb * 1024))} KB` : `${mb.toFixed(1)} MB`;
    }).catch(() => { $("#stat-storage").textContent = "—"; });
  }
}

/* ============================== actions ============================== */

async function activateLicenseFromInput() {
  const input = $("#license-input");
  const msg = $("#license-msg");
  try {
    await license.activate(input.value);
    await loadAll();
    msg.textContent = "Pro unlocked on this browser. Thank you!";
    msg.className = "tiny";
    input.value = "";
    render();
    toast("Pro activated");
    return true;
  } catch (e) {
    msg.textContent = e.message || "That license key is not valid.";
    msg.className = "tiny err";
    return false;
  }
}

async function bulkExport() {
  if (!state.entitlement.bulkExport) {
    showModal("One-click Markdown ZIP export is a Pro feature. The Free plan includes single-conversation export.");
    return;
  }
  const convs = filteredResults().map((r) => r.conversation);
  if (!convs.length) { toast("Nothing to export in this view"); return; }
  const names = {};
  for (const f of state.folders) names[f.id] = f.name;
  const bytes = convsToZipBytes(convs, names);
  downloadBytes(`ChatArchive-${convs.length}-conversations.zip`, bytes);
  toast(`Exported ${convs.length} conversations as Markdown ZIP`);
}

/* ============================== wiring ============================== */

function wire() {
  // search
  const search = $("#search-input");
  let timer = null;
  search.addEventListener("input", () => {
    state.query = search.value;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (state.view !== "library") state.view = "library";
      render();
    }, 100);
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { search.value = ""; state.query = ""; render(); search.blur(); }
  });
  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(tag)) { e.preventDefault(); search.focus(); }
    if (e.key === "Escape") {
      if (!$("#modal").hidden) { closeModal(); return; }
      if (state.view === "reader") { state.view = "library"; state.deleteArmed = false; render(); }
    }
  });

  $("#nav-all").addEventListener("click", () => { state.filter = { kind: "all" }; state.view = "library"; render(); });
  $("#nav-starred").addEventListener("click", () => { state.filter = { kind: "starred" }; state.view = "library"; render(); });
  $("#nav-prompts").addEventListener("click", () => { state.view = "prompts"; render(); });
  $("#nav-import").addEventListener("click", () => { state.view = "import"; render(); });
  $("#nav-settings").addEventListener("click", () => { state.view = "settings"; render(); });
  $("#btn-import-top").addEventListener("click", () => { state.view = "import"; render(); });
  $("#btn-empty-import").addEventListener("click", () => { state.view = "import"; render(); });
  $("#btn-load-sample").addEventListener("click", loadSample);
  $("#btn-load-sample2").addEventListener("click", loadSample);

  $("#sort-select").addEventListener("change", (e) => { state.sort = e.target.value; render(); });
  $("#btn-bulk-export").addEventListener("click", bulkExport);

  // folders
  $("#folder-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#folder-name-input");
    const name = input.value.trim();
    if (!name) return;
    if (state.folders.length >= state.entitlement.maxFolders) {
      showModal(`The Free plan includes up to ${state.entitlement.maxFolders} folders.`);
      return;
    }
    if (state.folders.some((f) => f.name.toLowerCase() === name.toLowerCase())) { toast("A folder with that name already exists"); return; }
    await db.addFolder(name);
    input.value = "";
    await loadAll();
    render();
    toast("Folder created");
  });

  // reader actions
  $("#btn-reader-back").addEventListener("click", () => { state.view = "library"; state.deleteArmed = false; render(); });
  $("#btn-reader-star").addEventListener("click", async () => {
    const c = state.convs.find((x) => x.id === state.selectedId);
    if (!c) return;
    await db.patchConversation(c.id, { starred: !c.starred });
    await loadAll(); render();
  });
  $("#reader-folder-select").addEventListener("change", async (e) => {
    const c = state.convs.find((x) => x.id === state.selectedId);
    if (!c) return;
    await db.patchConversation(c.id, { folderId: e.target.value || null });
    await loadAll(); render();
    toast(e.target.value ? "Moved to folder" : "Removed from folder");
  });
  $("#btn-export-md").addEventListener("click", () => {
    const c = state.convs.find((x) => x.id === state.selectedId);
    if (!c) return;
    downloadText(safeFilename(c.title) + ".md", conversationToMarkdown(c), "text/markdown;charset=utf-8");
    toast("Markdown exported");
  });
  $("#btn-export-json").addEventListener("click", () => {
    const c = state.convs.find((x) => x.id === state.selectedId);
    if (!c) return;
    downloadText(safeFilename(c.title) + ".json", conversationToJSON(c), "application/json;charset=utf-8");
    toast("JSON exported");
  });
  $("#btn-copy-md").addEventListener("click", async () => {
    const c = state.convs.find((x) => x.id === state.selectedId);
    if (!c) return;
    try { await navigator.clipboard.writeText(conversationToMarkdown(c)); toast("Markdown copied"); }
    catch (e) { toast("Copy blocked by browser — use Export .md instead"); }
  });
  $("#btn-delete").addEventListener("click", async () => {
    const c = state.convs.find((x) => x.id === state.selectedId);
    if (!c) return;
    if (!state.deleteArmed) { state.deleteArmed = true; renderReader(); return; }
    await db.removeConversations([c.id]);
    state.deleteArmed = false;
    state.selectedId = null;
    state.view = "library";
    await loadAll(); render();
    toast("Conversation deleted");
  });

  // import
  const fileInput = $("#file-input");
  fileInput.addEventListener("change", async (e) => { await handleFiles(e.target.files); fileInput.value = ""; });
  const dz = $("#dropzone");
  dz.addEventListener("click", (e) => { if (e.target === dz || e.target.tagName === "svg" || e.target.tagName === "path" || e.target.tagName === "STRONG" || e.target.tagName === "SPAN") fileInput.click(); });
  dz.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", async (e) => { e.preventDefault(); dz.classList.remove("over"); await handleFiles(e.dataTransfer.files); });

  // prompts
  $("#prompt-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = $("#prompt-title").value.trim();
    const body = $("#prompt-body").value.trim();
    if (!title || !body) { toast("Add a title and a prompt body"); return; }
    if (state.prompts.length >= state.entitlement.maxPrompts) {
      showModal(`The Free plan includes up to ${state.entitlement.maxPrompts} saved prompts.`);
      return;
    }
    await db.savePrompt({ title, body });
    $("#prompt-title").value = ""; $("#prompt-body").value = "";
    await loadAll(); render();
    toast("Prompt saved");
  });

  // settings
  $("#btn-activate").addEventListener("click", activateLicenseFromInput);
  $("#license-input").addEventListener("keydown", (e) => { if (e.key === "Enter") activateLicenseFromInput(); });
  $("#btn-deactivate").addEventListener("click", async () => { await license.deactivate(); await loadAll(); render(); toast("License removed"); });
  $("#btn-export-backup").addEventListener("click", async () => {
    const backup = await db.exportBackup();
    downloadText(`chatarchive-backup-${fmtDate(Date.now())}.json`, JSON.stringify(backup, null, 2), "application/json;charset=utf-8");
    toast("Backup exported");
  });
  $("#backup-input").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const r = await db.importBackup(obj);
      await loadAll(); render();
      toast(`Restored ${r.conversations} conversations`);
    } catch (err) { toast("That backup file could not be read"); }
  });
  $("#btn-clear-all").addEventListener("click", async () => {
    const btn = $("#btn-clear-all");
    if (!state.clearArmed) { state.clearArmed = true; btn.textContent = "Click again to delete everything"; return; }
    state.clearArmed = false; btn.textContent = "Delete all data";
    await db.clearAll();
    state.selectedId = null; state.filter = { kind: "all" }; state.query = ""; $("#search-input").value = "";
    await loadAll(); render();
    toast("All local data deleted");
  });

  // modal
  $("#btn-modal-close").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  $("#btn-modal-key").addEventListener("click", () => { closeModal(); state.view = "settings"; render(); $("#license-input").focus(); });
}

/* ============================== boot ============================== */

async function init() {
  wire();
  await loadAll();
  const params = new URLSearchParams(location.search);
  if (params.get("view") === "import") state.view = "import";
  if (params.get("q")) { state.query = params.get("q"); $("#search-input").value = state.query; }
  state.ready = true;
  render();
}

window.__chatarchive = {
  state,
  refresh: async () => { await loadAll(); render(); },
  activate: async (key) => { await license.activate(key); await loadAll(); render(); },
  makeKey: license.makeKey,
  api: { db, license, searchConversations, parseExportFiles, readZip, conversationToMarkdown, convsToZipBytes },
};

init().catch((e) => { console.error(e); toast("Failed to start: " + e.message); });
