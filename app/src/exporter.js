// Export helpers: Markdown (Obsidian-ready), JSON, CSV, and ZIP bundles.

import { createZip } from "./zip.js";

export const ROLE_LABEL = { user: "User", assistant: "Assistant", system: "System", tool: "Tool", unknown: "Unknown" };

function yamlStr(s) {
  return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ") + '"';
}

function iso(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? d.toISOString() : "";
}

export function safeFilename(name, fallback = "conversation") {
  const base = String(name || fallback).replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return base || fallback;
}

export function conversationToMarkdown(conv) {
  const lines = [];
  lines.push("---");
  lines.push(`title: ${yamlStr(conv.title)}`);
  lines.push(`provider: ${conv.provider}`);
  lines.push(`created: ${iso(conv.createdAt)}`);
  lines.push(`updated: ${iso(conv.updatedAt)}`);
  lines.push(`messages: ${conv.messageCount ?? conv.messages.length}`);
  lines.push(`tags: [${(conv.tags || []).map(yamlStr).join(", ")}]`);
  lines.push("source: ChatArchive");
  lines.push("---");
  lines.push("");
  lines.push(`# ${conv.title}`);
  lines.push("");
  lines.push(`> ${conv.provider} · ${conv.messages.length} messages · ${iso(conv.createdAt).slice(0, 10)}`);
  lines.push("");
  for (const m of conv.messages) {
    lines.push(`## ${ROLE_LABEL[m.role] || m.role}`);
    lines.push("");
    lines.push(m.text.replace(/\r\n/g, "\n"));
    lines.push("");
  }
  return lines.join("\n");
}

export function conversationToJSON(conv) {
  return JSON.stringify({
    id: conv.id, provider: conv.provider, title: conv.title,
    createdAt: iso(conv.createdAt), updatedAt: iso(conv.updatedAt),
    tags: conv.tags || [], messages: conv.messages.map((m) => ({ role: m.role, text: m.text, createdAt: iso(m.createdAt) })),
  }, null, 2);
}

function csvCell(v) {
  const s = String(v == null ? "" : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function conversationsToCSV(convs) {
  const rows = [["id", "provider", "title", "created", "updated", "messages", "words", "folder", "starred", "tags"]];
  for (const c of convs) {
    rows.push([c.id, c.provider, c.title, iso(c.createdAt), iso(c.updatedAt), c.messageCount ?? c.messages.length, c.wordCount ?? "", c.folderName || "", c.starred ? "yes" : "no", (c.tags || []).join(";")]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}

export function convsToZipBytes(convs, folderNames = {}) {
  const files = [];
  const used = new Map();
  for (const c of convs) {
    const dir = c.provider || "other";
    let name = safeFilename(c.title);
    const key = dir + "/" + name.toLowerCase();
    const n = (used.get(key) || 0) + 1;
    used.set(key, n);
    if (n > 1) name = `${name} (${n})`;
    files.push({ name: `ChatArchive/${dir}/${name}.md`, bytes: conversationToMarkdown(c) });
  }
  files.push({ name: "ChatArchive/index.csv", bytes: conversationsToCSV(convs.map((c) => ({ ...c, folderName: folderNames[c.folderId] || "" }))) });
  return createZip(files);
}

export function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
  const blob = text instanceof Blob ? text : new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1500);
}

export function downloadBytes(filename, bytes, mime = "application/zip") {
  downloadText(filename, new Blob([bytes], { type: mime }), mime);
}
