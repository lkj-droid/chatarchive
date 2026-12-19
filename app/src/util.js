// Small shared helpers for dates and DOM.

export function fmtDate(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return "—";
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function fmtRelative(ms) {
  if (!ms) return "—";
  const diff = Date.now() - ms;
  const day = 86400000;
  if (diff < 0) return fmtDate(ms);
  if (diff < 3600000) return Math.max(1, Math.round(diff / 60000)) + "m ago";
  if (diff < day) return Math.round(diff / 3600000) + "h ago";
  if (diff < day * 30) return Math.round(diff / day) + "d ago";
  return fmtDate(ms);
}

export function fmtNumber(n) {
  return Number(n || 0).toLocaleString("en-US");
}

export function $(sel, root = document) { return root.querySelector(sel); }
export function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

export function providerLabel(p) {
  const map = { chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", grok: "Grok", deepseek: "DeepSeek", perplexity: "Perplexity", generic: "Other" };
  return map[p] || p;
}

export function extractVariables(body) {
  const vars = new Set();
  const re = /\{\{\s*([a-zA-Z0-9_\- ]{1,40})\s*\}\}/g;
  let m;
  while ((m = re.exec(body || "")) !== null) vars.add(m[1].trim());
  return Array.from(vars);
}
