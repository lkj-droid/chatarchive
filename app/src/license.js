// Offline license keys (v1). In production, keys are issued by Paddle (merchant of record)
// and verified online through the Paddle license API / webhook. The offline check below
// lets the prototype work end-to-end without any backend or network request.

import * as db from "./db.js";

export const PLANS = {
  free: { id: "free", label: "Free", maxConversations: 75, maxFolders: 3, maxPrompts: 10, bulkExport: false },
  pro: { id: "pro", label: "Pro", maxConversations: Infinity, maxFolders: Infinity, maxPrompts: Infinity, bulkExport: true },
};

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

function checksum(payload) {
  return fnv1a(payload + "|chatarchive-v1").toString(16).padStart(8, "0").slice(0, 4).toUpperCase();
}

export function normalizeKey(key) {
  return String(key || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function validateKey(key) {
  const n = normalizeKey(key);
  if (n.length !== 14 || !n.startsWith("CA")) return false;
  const payload = n.slice(2, 10);
  const sum = n.slice(10, 14);
  if ([...payload].some((ch) => !ALPHABET.includes(ch))) return false;
  return checksum(payload) === sum;
}

/** Used by tooling/tests only — the real shop issues keys from Paddle. */
export function makeKey(payload8) {
  const p = String(payload8).toUpperCase().replace(/[^A-Z0-9]/g, "").padEnd(8, "X").slice(0, 8).split("").map((c) => (ALPHABET.includes(c) ? c : "X")).join("");
  const sum = checksum(p);
  return `CA-${p.slice(0, 4)}-${p.slice(4, 8)}-${sum}`;
}

export async function getLicense() {
  return await db.getMeta("license", null);
}

export async function getEntitlement() {
  const lic = await getLicense();
  if (lic && lic.key && validateKey(lic.key)) return { ...PLANS.pro, license: lic };
  return { ...PLANS.free, license: null };
}

export async function activate(key) {
  const clean = normalizeKey(key);
  if (!validateKey(clean)) throw new Error("That license key is not valid.");
  const lic = { key: formatKey(clean), plan: "pro", activatedAt: Date.now(), source: "offline" };
  await db.setMeta("license", lic);
  return lic;
}

export function formatKey(clean) {
  return `CA-${clean.slice(2, 6)}-${clean.slice(6, 10)}-${clean.slice(10, 14)}`;
}

export async function deactivate() {
  await db.setMeta("license", null);
}
