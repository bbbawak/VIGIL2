/** Invite-only accounts. Passwords are stored as salted scrypt hashes, invite codes as hashes. Single private host. */
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { atomicJson, withLocalFileLock } from "./atomic-files";
import { familyFolder, OWNER, sharedDir } from "./family";

export type Account = { id: string; familyId: string; email: string; name: string; salt: string; hash: string; session: number; createdAt: string; consentAt: string; consentVersion: string };
export type Family = { id: string; name: string; createdAt: string; retentionDays: number | null };
type Invite = { codeHash: string; expiresAt: number; familyId?: string; resetAccountId?: string };
type Book = { version: 1; accounts: Account[]; families: Family[]; invites: Invite[]; failures: Record<string, { since: number; count: number }>; ownerRetentionDays?: number | null };

export const CONSENT_VERSION = "2026-12-pilot";
export const RETENTION_CHOICES = [30, 90, 365] as const;
const INVITE_MS = 7 * 24 * 60 * 60_000, MAX_FAMILY = 4, WINDOW_MS = 5 * 60_000, MAX_FAILURES = 5, MAX_FAILURES_ALL = 60;

const file = () => path.join(sharedDir(), "accounts.json");
function read(): Book {
  const empty: Book = { version: 1, accounts: [], families: [], invites: [], failures: {} };
  if (!existsSync(file())) return empty;
  const book = JSON.parse(readFileSync(file(), "utf8")) as Book;
  if (book?.version !== 1 || !Array.isArray(book.accounts) || !Array.isArray(book.families)) throw new Error("Accounts are unreadable. Restore a verified backup.");
  return book;
}
function change<T>(fn: (book: Book) => T): T {
  return withLocalFileLock(file(), () => { const book = read(); const out = fn(book); atomicJson(file(), book); return out; });
}
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const scrypt = (password: string, salt: string) => scryptSync(password.normalize("NFKC"), Buffer.from(salt, "hex"), 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const cleanEmail = (value: string) => value.trim().toLowerCase();

function checkPassword(password: string) {
  if (password.length < 10) throw new Error("Use a password with at least 10 characters.");
  if (password.length > 200) throw new Error("That password is too long.");
}

export function accountById(id: string) { return read().accounts.find((row) => row.id === id); }
export function familyIds() { return read().families.map((row) => row.id); }

/** The owner invites a new family. A family member invites another adult into their own family. */
export function createInvite(by: { familyId: string }, now = Date.now()) {
  const code = randomBytes(18).toString("base64url");
  change((book) => {
    book.invites = book.invites.filter((row) => row.expiresAt > now);
    const familyId = by.familyId === OWNER ? undefined : by.familyId;
    if (familyId) {
      if (!book.families.some((row) => row.id === familyId)) throw new Error("Family not found.");
      const used = book.accounts.filter((row) => row.familyId === familyId).length + book.invites.filter((row) => row.familyId === familyId).length;
      if (used >= MAX_FAMILY) throw new Error(`A family can have up to ${MAX_FAMILY} adults.`);
    }
    book.invites.push({ codeHash: sha(code), expiresAt: now + INVITE_MS, familyId });
  });
  return code;
}
/** Owner only: a one-time code that lets one person choose a new password. */
export function createReset(accountId: string, now = Date.now()) {
  const code = randomBytes(18).toString("base64url");
  change((book) => {
    if (!book.accounts.some((row) => row.id === accountId)) throw new Error("Account not found.");
    book.invites = book.invites.filter((row) => row.expiresAt > now && row.resetAccountId !== accountId);
    book.invites.push({ codeHash: sha(code), expiresAt: now + 24 * 60 * 60_000, resetAccountId: accountId });
  });
  return code;
}

export function useCode(input: { code: string; email: string; password: string; name: string; consent: boolean }, now = Date.now()): Account {
  checkPassword(input.password);
  const email = cleanEmail(input.email);
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email.");
  return change((book) => {
    const codeHash = sha(input.code.trim());
    const invite = book.invites.find((row) => row.codeHash === codeHash && row.expiresAt > now);
    if (!invite) throw new Error("That invite code is wrong, used or out of date.");
    const salt = randomBytes(16).toString("hex"), hash = scrypt(input.password, salt).toString("hex");
    let account: Account;
    if (invite.resetAccountId) {
      const found = book.accounts.find((row) => row.id === invite.resetAccountId && row.email === email);
      if (!found) throw new Error("Use the email this code was made for.");
      account = Object.assign(found, { salt, hash, session: found.session + 1 });
      delete book.failures[sha(email)];
    } else {
      const name = input.name.trim().slice(0, 80);
      if (!name) throw new Error("Enter your name.");
      if (!input.consent) throw new Error("Confirm you are an adult and have permission for the children you add.");
      if (book.accounts.some((row) => row.email === email)) throw new Error("That email cannot be used.");
      const at = new Date(now).toISOString();
      const familyId = invite.familyId ?? randomUUID();
      if (!invite.familyId) book.families.push({ id: familyId, name: `${name}'s family`, createdAt: at, retentionDays: null });
      else if (!book.families.some((row) => row.id === familyId)) throw new Error("That family no longer exists.");
      account = { id: randomUUID(), familyId, email, name, salt, hash, session: 1, createdAt: at, consentAt: at, consentVersion: CONSENT_VERSION };
      book.accounts.push(account);
    }
    book.invites = book.invites.filter((row) => row !== invite);
    return { ...account };
  });
}

export function signIn(emailText: string, password: string, now = Date.now()): Account | "limited" | "invalid" {
  const email = cleanEmail(emailText), key = sha(email);
  const book = read();
  const recent = (row?: { since: number; count: number }) => (row && now - row.since < WINDOW_MS ? row.count : 0);
  const total = Object.values(book.failures).reduce((sum, row) => sum + recent(row), 0);
  if (recent(book.failures[key]) >= MAX_FAILURES || total >= MAX_FAILURES_ALL) return "limited";
  const account = book.accounts.find((row) => row.email === email);
  // Unknown emails cost the same time as known ones.
  const tried = scrypt(password.slice(0, 200), account?.salt ?? "00".repeat(16));
  if (account && timingSafeEqual(tried, Buffer.from(account.hash, "hex"))) {
    if (book.failures[key]) change((next) => { delete next.failures[key]; });
    return account;
  }
  change((next) => {
    for (const [name, row] of Object.entries(next.failures)) if (now - row.since >= WINDOW_MS) delete next.failures[name];
    const row = next.failures[key];
    next.failures[key] = row ? { ...row, count: row.count + 1 } : { since: now, count: 1 };
  });
  return "invalid";
}
export function signOutEverywhere(accountId: string) {
  change((book) => { const row = book.accounts.find((item) => item.id === accountId); if (!row) throw new Error("Account not found."); row.session++; });
}

export function retentionDays(familyId: string): number | null {
  const book = read();
  return (familyId === OWNER ? book.ownerRetentionDays : book.families.find((row) => row.id === familyId)?.retentionDays) ?? null;
}
export function setRetention(familyId: string, days: number | null) {
  if (days !== null && !(RETENTION_CHOICES as readonly number[]).includes(days)) throw new Error("Choose 30, 90 or 365 days, or keep until deleted.");
  change((book) => {
    if (familyId === OWNER) { book.ownerRetentionDays = days; return; }
    const family = book.families.find((row) => row.id === familyId);
    if (!family) throw new Error("Family not found.");
    family.retentionDays = days;
  });
}
export function familyMembers(familyId: string) {
  return read().accounts.filter((row) => row.familyId === familyId).map(({ id, name, email, createdAt }) => ({ id, name, email, createdAt }));
}
/** What the owner may see about families: who they are, never their players or videos. */
export function familyList() {
  return read().families.map((row) => ({ id: row.id, name: row.name, createdAt: row.createdAt, members: familyMembers(row.id) }));
}
/** Removes every account, invite, video, photo and record of one family. */
export function deleteFamily(familyId: string) {
  const folder = familyFolder(familyId);
  change((book) => {
    if (!book.families.some((row) => row.id === familyId)) throw new Error("Family not found.");
    book.accounts = book.accounts.filter((row) => row.familyId !== familyId);
    book.families = book.families.filter((row) => row.id !== familyId);
    book.invites = book.invites.filter((row) => row.familyId !== familyId && (!row.resetAccountId || book.accounts.some((item) => item.id === row.resetAccountId)));
  });
  rmSync(folder, { recursive: true, force: true });
}
