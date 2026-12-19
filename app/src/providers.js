// Normalizers for official AI-chat data exports.
// Supported in v1:
//   - ChatGPT export: conversations.json (array, `mapping` tree + `current_node`)
//   - Claude export:  conversations.json (array, `chat_messages`)
//   - Generic:        [{ title, messages:[{role, content|text, created_at}] }]
// Everything runs locally in the browser; nothing is uploaded anywhere.

const ROLE_MAP = {
  user: "user", human: "user",
  assistant: "assistant", ai: "assistant", model: "assistant",
  system: "system", tool: "tool", function: "tool",
};

export const PROVIDER_LABEL = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  grok: "Grok",
  deepseek: "DeepSeek",
  perplexity: "Perplexity",
  generic: "Other",
};

function toMs(v) {
  if (v == null) return null;
  if (typeof v === "number") return v > 1e12 ? Math.round(v) : Math.round(v * 1000); // seconds vs ms
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function cleanRole(role) {
  return ROLE_MAP[String(role || "").toLowerCase()] || "unknown";
}

function partsToText(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((p) => {
      if (typeof p === "string") return p;
      if (p && typeof p === "object") return p.text ?? p.content ?? (p.content_type ? `[${p.content_type}]` : "");
      return "";
    }).filter(Boolean).join("\n");
  }
  if (typeof content === "object") {
    if (Array.isArray(content.parts)) return partsToText(content.parts);
    if (typeof content.text === "string") return content.text;
    if (typeof content.content === "string") return content.content;
  }
  return "";
}

function hashId(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

function finish(conv) {
  const msgs = conv.messages.filter((m) => m.text && m.text.trim().length > 0);
  if (!conv.title) {
    const firstUser = msgs.find((m) => m.role === "user");
    conv.title = firstUser ? firstUser.text.trim().slice(0, 70) : "Untitled conversation";
  }
  const allText = msgs.map((m) => m.text).join("\n");
  const times = msgs.map((m) => m.createdAt).filter(Boolean);
  conv.messages = msgs;
  conv.messageCount = msgs.length;
  conv.charCount = allText.length;
  conv.wordCount = allText.split(/\s+/).filter(Boolean).length;
  conv.createdAt = conv.createdAt ?? (times.length ? Math.min(...times) : Date.now());
  conv.updatedAt = conv.updatedAt ?? (times.length ? Math.max(...times) : conv.createdAt);
  return conv;
}

export function normalizeChatGPT(conv) {
  let nodes = [];
  if (conv.mapping && typeof conv.mapping === "object") {
    // Follow the active branch: current_node -> parents -> root, then reverse.
    const path = [];
    const seen = new Set();
    let cur = conv.current_node;
    while (cur && conv.mapping[cur] && !seen.has(cur)) {
      seen.add(cur);
      path.push(conv.mapping[cur]);
      cur = conv.mapping[cur].parent;
    }
    if (!path.length) {
      // Fallback: depth-first walk from the root(s)
      const roots = Object.values(conv.mapping).filter((n) => n && !n.parent);
      const walk = (n) => {
        if (!n) return;
        path.push(n);
        for (const cid of n.children || []) walk(conv.mapping[cid]);
      };
      roots.forEach(walk);
    }
    nodes = path.reverse();
  }
  const messages = [];
  for (const n of nodes) {
    const m = n && n.message;
    if (!m) continue;
    const role = cleanRole(m.author && m.author.role);
    const text = partsToText(m.content).trim();
    if (!text) continue;
    messages.push({
      id: m.id || n.id || `m${messages.length}`,
      role,
      text,
      createdAt: toMs(m.create_time),
    });
  }
  const id = conv.id || conv.conversation_id || "c" + hashId(JSON.stringify(conv).slice(0, 500));
  return finish({
    id: `chatgpt:${id}`,
    provider: "chatgpt",
    title: (conv.title || "").trim(),
    createdAt: toMs(conv.create_time),
    updatedAt: toMs(conv.update_time),
    messages,
  });
}

export function normalizeClaude(conv) {
  const raw = conv.chat_messages || conv.messages || [];
  const messages = [];
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i] || {};
    const text = partsToText(m.text ?? m.content).trim();
    if (!text) continue;
    messages.push({
      id: m.uuid || m.id || `m${i}`,
      role: cleanRole(m.sender ?? m.role),
      text,
      createdAt: toMs(m.created_at ?? m.createdAt),
    });
  }
  const id = conv.uuid || conv.id || "c" + hashId(JSON.stringify(conv).slice(0, 500));
  return finish({
    id: `claude:${id}`,
    provider: "claude",
    title: (conv.name || conv.title || "").trim(),
    createdAt: toMs(conv.created_at ?? conv.createdAt),
    updatedAt: toMs(conv.updated_at ?? conv.updatedAt),
    messages,
  });
}

export function normalizeGeneric(conv, providerHint) {
  const provider = PROVIDER_LABEL[conv.provider] ? conv.provider : (providerHint || "generic");
  const raw = conv.messages || conv.chat_messages || [];
  const messages = [];
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i] || {};
    const text = partsToText(m.content ?? m.text).trim();
    if (!text) continue;
    messages.push({
      id: m.id || `m${i}`,
      role: cleanRole(m.role ?? m.sender),
      text,
      createdAt: toMs(m.created_at ?? m.createdAt ?? m.time),
    });
  }
  const id = conv.id || "c" + hashId((conv.title || "") + "|" + messages.map((m) => m.text.slice(0, 40)).join("|"));
  return finish({
    id: `${provider}:${id}`,
    provider,
    title: (conv.title || "").trim(),
    createdAt: toMs(conv.created_at ?? conv.createdAt),
    updatedAt: toMs(conv.updated_at ?? conv.updatedAt),
    messages,
  });
}

export function detectFormat(json) {
  let list = json;
  if (json && !Array.isArray(json) && Array.isArray(json.conversations)) list = json.conversations;
  if (json && !Array.isArray(json) && Array.isArray(json.chats)) list = json.chats;
  if (!Array.isArray(list)) {
    if (list && typeof list === "object" && (list.messages || list.chat_messages)) list = [list];
    else return { list: null, format: "unknown" };
  }
  for (const item of list.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    if (item.mapping) return { list, format: "chatgpt" };
    if (item.chat_messages) return { list, format: "claude" };
    if (item.messages) return { list, format: "generic" };
  }
  return { list, format: list.length === 0 ? "empty" : "unknown" };
}

/**
 * Parse one JSON export object into normalized conversations.
 * @returns {{format:string, conversations:Array, skipped:number}}
 */
export function normalizeExport(json) {
  const { list, format } = detectFormat(json);
  if (!list) throw new Error("Unrecognized JSON: expected a conversations array.");
  if (format === "empty") return { format, conversations: [], skipped: 0 };
  if (format === "unknown") throw new Error("Unrecognized JSON: no ChatGPT, Claude or generic conversations found.");
  const conversations = [];
  let skipped = 0;
  for (const item of list) {
    try {
      let c = null;
      if (format === "chatgpt") c = normalizeChatGPT(item);
      else if (format === "claude") c = normalizeClaude(item);
      else c = normalizeGeneric(item, item.provider);
      if (c && c.messages.length) conversations.push(c);
      else skipped++;
    } catch (e) {
      skipped++;
    }
  }
  return { format, conversations, skipped };
}

/**
 * Given a list of files from a ZIP or file picker, find the conversation JSON(s) and parse them.
 * files: [{name, bytes}]
 */
export function parseExportFiles(files) {
  const decoder = new TextDecoder("utf-8");
  const results = [];
  const warnings = [];
  const candidates = files.filter((f) => {
    const base = f.name.split("/").pop().toLowerCase();
    return base.endsWith(".json") && (base === "conversations.json" || base.startsWith("conversations") || f.name.toLowerCase().slice(-5) === ".json");
  });
  // Prefer files literally named conversations.json when present.
  const preferred = candidates.some((f) => f.name.split("/").pop().toLowerCase() === "conversations.json")
    ? candidates.filter((f) => f.name.split("/").pop().toLowerCase() === "conversations.json")
    : candidates;
  for (const f of preferred) {
    const base = f.name.split("/").pop();
    try {
      const text = decoder.decode(f.bytes).replace(/^\uFEFF/, "");
      const json = JSON.parse(text);
      const norm = normalizeExport(json);
      results.push({ file: base, ...norm });
    } catch (e) {
      warnings.push(`${base}: ${e.message || e}`);
    }
  }
  if (!results.length) {
    throw new Error("No conversations.json found in this file. Download your ChatGPT or Claude data export and try again.");
  }
  const conversations = [];
  const seen = new Set();
  let skipped = 0;
  for (const r of results) {
    skipped += r.skipped;
    for (const c of r.conversations) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      conversations.push(c);
    }
  }
  return { conversations, warnings, skipped, sources: results.map((r) => ({ file: r.file, format: r.format, count: r.conversations.length })) };
}
