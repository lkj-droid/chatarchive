// Full-text search over normalized conversations (runs locally, no index server).

export function norm(s) {
  return String(s == null ? "" : s).toLowerCase();
}

export function tokenize(query) {
  return norm(query).split(/\s+/).map((t) => t.trim()).filter(Boolean).slice(0, 12);
}

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Split text into [{text, hit}] parts for safe highlighted rendering. */
export function highlightParts(text, terms) {
  if (!terms || !terms.length) return [{ text, hit: false }];
  const re = new RegExp("(" + terms.map(escapeRegExp).sort((a, b) => b.length - a.length).join("|") + ")", "gi");
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}

function makeSnippet(text, terms, radius = 70) {
  const lower = norm(text);
  let idx = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (idx < 0 || i < idx)) idx = i;
  }
  if (idx < 0) idx = 0;
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + radius + 60);
  return (start > 0 ? "…" : "") + text.slice(start, end).replace(/\s+/g, " ").trim() + (end < text.length ? "…" : "");
}

/**
 * @param {Array} conversations
 * @param {string} query
 * @param {{provider?:string, folderId?:string, starred?:boolean, sort?:string}} opts
 */
export function searchConversations(conversations, query, opts = {}) {
  const terms = tokenize(query);
  const { provider = "all", folderId = null, starred = false, sort = "relevance" } = opts;

  const filtered = conversations.filter((c) => {
    if (provider !== "all" && c.provider !== provider) return false;
    if (folderId && c.folderId !== folderId) return false;
    if (starred && !c.starred) return false;
    return true;
  });

  if (!terms.length) {
    const sorted = filtered.slice();
    if (sort === "oldest") sorted.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    else if (sort === "title") sorted.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === "messages") sorted.sort((a, b) => (b.messageCount || 0) - (a.messageCount || 0));
    else sorted.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return sorted.map((c) => ({ conversation: c, score: 0, matches: [] }));
  }

  const results = [];
  for (const c of filtered) {
    const titleLower = norm(c.title);
    let score = 0;
    const titleHits = terms.filter((t) => titleLower.includes(t)).length;
    if (titleHits) score += titleHits * 6;

    const haystack = norm(c.title + "\n" + c.messages.map((m) => m.text).join("\n"));
    if (!terms.every((t) => haystack.includes(t))) continue; // AND semantics

    const matches = [];
    for (const m of c.messages) {
      const tl = norm(m.text);
      if (terms.some((t) => tl.includes(t))) {
        matches.push({ messageId: m.id, role: m.role, snippet: makeSnippet(m.text, terms) });
        if (matches.length >= 3) break;
      }
    }
    score += matches.length;
    // small recency tiebreaker
    score += Math.min(1, (c.updatedAt || 0) / 4e12);
    results.push({ conversation: c, score, matches, terms });
  }
  if (sort === "oldest") results.sort((a, b) => (a.conversation.updatedAt || 0) - (b.conversation.updatedAt || 0));
  else if (sort === "title") results.sort((a, b) => a.conversation.title.localeCompare(b.conversation.title));
  else if (sort === "messages") results.sort((a, b) => (b.conversation.messageCount || 0) - (a.conversation.messageCount || 0));
  else results.sort((a, b) => b.score - a.score || (b.conversation.updatedAt || 0) - (a.conversation.updatedAt || 0));
  return results;
}
