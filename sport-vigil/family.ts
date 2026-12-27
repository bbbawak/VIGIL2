/**
 * Whose data is this? Every family has its own folder, state file, videos, photos and jobs.
 * The computer's owner keeps the original locations, so existing data stays where it is.
 * Web code that asks for data without a signed-in account gets an error, never somebody's files.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";

export const OWNER = "owner";
type Who = { familyId: string; accountId: string };
const here = new AsyncLocalStorage<Who>();

export function validFamily(id: string) {
  return id === OWNER || /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
}
export function inFamily<T>(who: Who, fn: () => T): T {
  if (!validFamily(who.familyId)) throw new Error("Unknown family.");
  return here.run({ ...who }, fn);
}
export function currentAccount(): Who {
  const who = here.getStore();
  if (!who && process.env.NEXT_RUNTIME) throw new Error("Sign in required.");
  return who ?? { familyId: OWNER, accountId: OWNER };
}
/** Accounts and logs live beside the owner's data, outside every family folder. */
export function sharedDir() {
  return path.dirname(process.env.SPORT_VIGIL_DATA_FILE?.trim() || path.join(process.cwd(), "data", "sport-vigil.json"));
}
export function familyFolder(id: string) {
  if (id === OWNER || !validFamily(id)) throw new Error("Unknown family.");
  return path.join(sharedDir(), "families", id);
}
export function familyPath(name: string, ownerPath: () => string) {
  const { familyId } = currentAccount();
  return familyId === OWNER ? ownerPath() : path.join(familyFolder(familyId), name);
}
