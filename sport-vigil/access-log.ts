/** Who opened, added or removed what, and when. Ids only: no names, emails or file names. Kept 90 days. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withLocalFileLock } from "./atomic-files";
import { currentAccount, sharedDir } from "./family";

export type AccessKind = "SIGN_IN" | "JOINED" | "PASSWORD_RESET" | "VIDEO_OPENED" | "PHOTO_OPENED" | "HIGHLIGHT_OPENED" | "HIGHLIGHT_DOWNLOADED" | "VIDEO_ADDED" | "PHOTO_ADDED" | "MATCH_DELETED" | "PLAYER_DELETED" | "FAMILY_DELETED" | "DATA_EXPORTED" | "INVITE_CREATED" | "RETENTION_CHANGED" | "MATCH_EXPIRED";
export type AccessRow = { at: string; familyId: string; accountId: string; kind: AccessKind; ref?: string };
const KEEP_MS = 90 * 24 * 60 * 60_000, TRIM_AT = 2 * 1024 * 1024, REPEAT_MS = 10 * 60_000;
const file = () => path.join(sharedDir(), "access-log.jsonl");
const seen = new Map<string, number>();

function rows(): AccessRow[] {
  if (!existsSync(file())) return [];
  return readFileSync(file(), "utf8").split("\n").flatMap((line) => { try { return line ? [JSON.parse(line) as AccessRow] : []; } catch { return []; } });
}
/** A playing video asks for many pieces, so the same thing opened by the same person is noted once in ten minutes. */
export function logAccess(kind: AccessKind, ref?: string, who = currentAccount(), now = Date.now()) {
  if (kind.endsWith("_OPENED")) {
    const key = `${file()}|${who.accountId}|${kind}|${ref}`;
    if (now - (seen.get(key) ?? -Infinity) < REPEAT_MS) return;
    if (seen.size > 5_000) seen.clear();
    seen.set(key, now);
  }
  const write = () => withLocalFileLock(file(), () => {
    mkdirSync(sharedDir(), { recursive: true, mode: 0o700 });
    if (existsSync(file()) && readFileSync(file()).length > TRIM_AT) {
      const kept = rows().filter((row) => now - Date.parse(row.at) < KEEP_MS), temp = `${file()}.tmp`;
      writeFileSync(temp, kept.map((row) => JSON.stringify(row) + "\n").join(""), { mode: 0o600 });
      renameSync(temp, file());
    }
    appendFileSync(file(), JSON.stringify({ at: new Date(now).toISOString(), familyId: who.familyId, accountId: who.accountId, kind, ref } satisfies AccessRow) + "\n", { mode: 0o600 });
  });
  if (!kind.endsWith("_OPENED")) return write();
  // A stuck log must not stop a family from watching their own video. Changes and deletions still have to be logged.
  try { write(); } catch (error) { console.error("Activity log error", error instanceof Error ? error.name : "unknown"); }
}
export function accessLog(familyId: string, limit = 100, now = Date.now()) {
  return rows().filter((row) => row.familyId === familyId && now - Date.parse(row.at) < KEEP_MS).slice(-limit).reverse();
}
