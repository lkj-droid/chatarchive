// IndexedDB storage for ChatArchive. Everything stays in the user's browser.

const DB_NAME = "chatarchive";
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("conversations")) db.createObjectStore("conversations", { keyPath: "id" });
      if (!db.objectStoreNames.contains("folders")) db.createObjectStore("folders", { keyPath: "id" });
      if (!db.objectStoreNames.contains("prompts")) db.createObjectStore("prompts", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(storeName, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    const out = fn(store);
    t.oncomplete = () => resolve(out && out.__value !== undefined ? out.__value : out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllConversations() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("conversations", "readonly");
    const req = t.objectStore("conversations").getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function getConversation(id) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction("conversations", "readonly").objectStore("conversations").get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/** Insert or update normalized conversations, preserving user metadata (folder/star/tags/notes). */
export async function putConversations(convs) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("conversations", "readwrite");
    const store = t.objectStore("conversations");
    let created = 0, updated = 0;
    let pending = convs.length;
    if (!pending) { resolve({ created: 0, updated: 0 }); return; }
    for (const c of convs) {
      const getReq = store.get(c.id);
      getReq.onsuccess = () => {
        const prev = getReq.result;
        if (prev) {
          updated++;
          store.put({ ...prev, ...c, folderId: prev.folderId ?? null, starred: !!prev.starred, tags: prev.tags || [], notes: prev.notes || "", importedAt: prev.importedAt || Date.now() });
        } else {
          created++;
          store.put({ ...c, folderId: null, starred: false, tags: [], notes: "", importedAt: Date.now() });
        }
        if (--pending === 0) { /* wait for tx complete */ }
      };
      getReq.onerror = () => reject(getReq.error);
    }
    t.oncomplete = () => resolve({ created, updated });
    t.onerror = () => reject(t.error);
  });
}

export async function patchConversation(id, patch) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("conversations", "readwrite");
    const store = t.objectStore("conversations");
    const g = store.get(id);
    g.onsuccess = () => {
      const cur = g.result;
      if (!cur) { reject(new Error("Conversation not found")); return; }
      store.put({ ...cur, ...patch });
    };
    t.oncomplete = () => resolve(true);
    t.onerror = () => reject(t.error);
  });
}

export async function removeConversations(ids) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction("conversations", "readwrite");
    const store = t.objectStore("conversations");
    for (const id of ids) store.delete(id);
    t.oncomplete = () => resolve(ids.length);
    t.onerror = () => reject(t.error);
  });
}

/* ---------- folders ---------- */

export async function listFolders() {
  const db = await open();
  const all = await reqPromise(db.transaction("folders", "readonly").objectStore("folders").getAll());
  return (all || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function addFolder(name) {
  const db = await open();
  const f = { id: "f_" + Math.random().toString(36).slice(2, 10), name: name.trim(), createdAt: Date.now() };
  await tx("folders", "readwrite", (s) => s.put(f));
  return f;
}

export async function deleteFolder(id) {
  const db = await open();
  await tx("folders", "readwrite", (s) => s.delete(id));
  // unassign conversations from this folder
  const convs = await getAllConversations();
  const affected = convs.filter((c) => c.folderId === id);
  for (const c of affected) await patchConversation(c.id, { folderId: null });
  return affected.length;
}

/* ---------- prompts ---------- */

export async function listPrompts() {
  const db = await open();
  const all = await reqPromise(db.transaction("prompts", "readonly").objectStore("prompts").getAll());
  return (all || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function savePrompt(p) {
  const db = await open();
  const rec = { id: p.id || "p_" + Math.random().toString(36).slice(2, 10), title: p.title || "", body: p.body || "", tags: p.tags || [], createdAt: p.createdAt || Date.now(), updatedAt: Date.now() };
  await tx("prompts", "readwrite", (s) => s.put(rec));
  return rec;
}

export async function deletePrompt(id) {
  const db = await open();
  await tx("prompts", "readwrite", (s) => s.delete(id));
}

/* ---------- meta ---------- */

export async function getMeta(key, fallback = null) {
  const db = await open();
  const rec = await reqPromise(db.transaction("meta", "readonly").objectStore("meta").get(key));
  return rec ? rec.value : fallback;
}

export async function setMeta(key, value) {
  const db = await open();
  await tx("meta", "readwrite", (s) => s.put({ key, value }));
  return value;
}

/* ---------- backup / reset ---------- */

export async function exportBackup() {
  const [conversations, folders, prompts] = await Promise.all([getAllConversations(), listFolders(), listPrompts()]);
  return { app: "ChatArchive", version: 1, exportedAt: new Date().toISOString(), conversations, folders, prompts };
}

export async function importBackup(obj) {
  if (!obj || obj.app !== "ChatArchive") throw new Error("Not a ChatArchive backup file.");
  const conversations = Array.isArray(obj.conversations) ? obj.conversations : [];
  const folders = Array.isArray(obj.folders) ? obj.folders : [];
  const prompts = Array.isArray(obj.prompts) ? obj.prompts : [];
  const db = await open();
  for (const f of folders) await tx("folders", "readwrite", (s) => s.put(f));
  for (const p of prompts) await tx("prompts", "readwrite", (s) => s.put(p));
  for (const c of conversations) await tx("conversations", "readwrite", (s) => s.put(c));
  return { conversations: conversations.length, folders: folders.length, prompts: prompts.length };
}

export async function clearAll() {
  const db = await open();
  const license = await getMeta("license", null);
  for (const name of ["conversations", "folders", "prompts", "meta"]) {
    await tx(name, "readwrite", (s) => s.clear());
  }
  // A paid license belongs to the user, not to the data — keep it after a data wipe.
  if (license) await setMeta("license", license);
}

export async function clearConversations() {
  const db = await open();
  await tx("conversations", "readwrite", (s) => s.clear());
}
