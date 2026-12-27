import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { GET as account, POST as accountAction } from "../src/app/api/account/route";
import { POST as join } from "../src/app/api/auth/join/route";
import { POST as login } from "../src/app/api/auth/login/route";
import { GET as media } from "../src/app/api/sport/media/[id]/route";
import { GET as photo } from "../src/app/api/sport/photo/route";
import { GET as sport, POST as sportAction } from "../src/app/api/sport/route";
import { proxy } from "../src/proxy";
import { accountById, createInvite, familyIds, signIn, useCode as redeem } from "./accounts";
import { currentAccount, familyFolder, inFamily, OWNER } from "./family";
import { expireMatches } from "./privacy";
import { getSportState, mutateSport, sportDataFile } from "./store";
import { sportUploadDir } from "./uploads";

const dir = mkdtempSync(path.join(tmpdir(), "vigil2-families-"));
const saved = { ...process.env };
const TOKEN = "families-test-operator-token-0123456789";
const post = (body: unknown, cookie = "") => new Request("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify(body) });
const get = (cookie = "", query = "") => new Request("http://localhost/api" + query, { headers: { cookie } });
const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0]!;
const at = (id: string) => ({ params: Promise.resolve({ id }) });
async function newFamily(name: string) {
  const res = await join(post({ code: createInvite({ familyId: OWNER }), email: `${name}@example.com`, name, password: "correct horse " + name, consent: true }));
  assert.equal(res.status, 200);
  return { cookie: cookieOf(res), who: { familyId: familyIds().at(-1)!, accountId: "test" } };
}
let ann: Awaited<ReturnType<typeof newFamily>>, bob: typeof ann;
/** One player, one match with a real file on disk, one photo. */
function fill(who: typeof ann.who, tag: string) {
  return inFamily(who, () => {
    const clip = path.join(sportUploadDir(), `${tag}.mp4`), picture = path.join(sportUploadDir(), "photos", `${tag}.jpg`);
    mkdirSync(path.dirname(picture), { recursive: true });
    writeFileSync(clip, "video " + tag); writeFileSync(picture, "photo " + tag);
    mutateSport((state) => {
      state.players.push({ id: `p-${tag}`, displayName: tag } as never);
      state.playerPhotos.push({ id: `ph-${tag}`, playerId: `p-${tag}`, path: picture } as never);
      state.matches.push({ id: `m-${tag}`, name: tag, teams: [], videoSourceIds: [`v-${tag}`], createdAt: new Date().toISOString() } as never);
      state.videoSources.push({ id: `v-${tag}`, matchId: `m-${tag}`, label: "c", storagePath: clip, createdAt: new Date().toISOString() } as never);
      state.events.push({ id: `e-${tag}`, matchId: `m-${tag}`, type: "PASS", fromPlayerId: `p-${tag}`, evidenceIds: [], startSec: 1, endSec: 1 } as never);
      state.follows.push({ id: `f-${tag}`, matchId: `m-${tag}`, videoSourceId: `v-${tag}`, playerId: `p-${tag}`, path: [], startSec: 0, endSec: 1 } as never);
    });
    return { clip, picture };
  });
}
before(async () => {
  Object.assign(process.env, { SPORT_VIGIL_DATA_FILE: path.join(dir, "state.json"), SPORT_VIGIL_UPLOAD_DIR: path.join(dir, "uploads"), SPORT_VIGIL_JOB_DIR: path.join(dir, "jobs"), SPORT_VIGIL_PRIVATE_PILOT: "enabled", VIGIL_OPERATOR_TOKEN: TOKEN });
  delete process.env.SPORT_VIGIL_PUBLIC_ORIGIN; delete process.env.SPORT_VIGIL_PUBLIC_RELEASE;
  ann = await newFamily("ann"); bob = await newFamily("bob");
});
after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); rmSync(dir, { recursive: true, force: true }); });

describe("families", () => {
  it("every data route goes through the sign-in gate", () => {
    const walk = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((row) => (row.isDirectory() ? walk(path.join(folder, row.name)) : [path.join(folder, row.name)]));
    for (const file of walk("src/app/api").filter((row) => !row.includes("/auth/") && !row.includes("/moments/"))) {
      const text = readFileSync(file, "utf8");
      const verbs = [...text.matchAll(/export (?:async function|const|function) (GET|POST|PUT|PATCH|DELETE)\b(.*)/g)];
      assert.ok(verbs.length, file);
      for (const verb of verbs) assert.match(verb[2]!, /^ = forAccount\(/, `${file} ${verb[1]}`);
    }
  });
  it("the web app refuses to touch data when nobody is signed in", () => {
    (process.env as Record<string, string>).NEXT_RUNTIME = "nodejs";
    try { assert.throws(() => getSportState(), /Sign in required/); assert.throws(() => sportUploadDir(), /Sign in required/); } finally { delete process.env.NEXT_RUNTIME; }
    assert.throws(() => inFamily({ familyId: "../../etc", accountId: "x" }, () => sportDataFile()), /Unknown family/);
  });
  it("keeps the family through waiting and does not mix two at once", async () => {
    const ask = (who: typeof ann.who, ms: number) => inFamily(who, async () => { await new Promise((r) => setTimeout(r, ms)); return currentAccount().familyId; });
    assert.deepEqual(await Promise.all([ask(ann.who, 20), ask(bob.who, 5)]), [ann.who.familyId, bob.who.familyId]);
  });
  it("one family cannot see or change another's players, videos or photos", async () => {
    fill(ann.who, "annkid"); fill(bob.who, "bobkid");
    const text = await (await sport(get(ann.cookie))).text();
    assert.match(text, /annkid/); assert.doesNotMatch(text, /bobkid/);
    assert.equal((await media(get(ann.cookie), at("v-annkid"))).status, 200);
    assert.equal((await media(get(ann.cookie), at("v-bobkid"))).status, 404);
    assert.equal((await photo(get(ann.cookie, "?id=ph-bobkid"))).status, 404);
    assert.equal((await photo(get(bob.cookie, "?id=ph-bobkid"))).status, 200);
    assert.equal((await sportAction(post({ action: "record_event", matchId: "m-bobkid", type: "PASS", startSec: 1 }, ann.cookie))).status, 400);
    assert.equal((await accountAction(post({ action: "delete_match", id: "m-bobkid" }, ann.cookie))).status, 400);
    assert.equal((await accountAction(post({ action: "delete_player", id: "p-bobkid" }, ann.cookie))).status, 400);
    assert.equal(inFamily(bob.who, () => getSportState().events.length), 1);
    // The owner sees who the families are, not their children or videos.
    const owner = cookieOf(await login(post({ token: TOKEN })));
    const seen = (await (await sport(get(owner))).text()) + (await (await account(get(owner))).text());
    assert.match(seen, /ann@example.com/); assert.doesNotMatch(seen, /annkid|bobkid/);
  });
  it("refuses no session, a changed session and owner-only actions", async () => {
    assert.equal((await sport(get())).status, 401);
    assert.equal((await sport(get(ann.cookie.replace(/.$/, (c) => (c === "a" ? "b" : "a"))))).status, 401);
    const parts = ann.cookie.split("."), other = bob.cookie.split(".");
    parts[3] = other[3]!; // somebody else's account under Ann's signature
    assert.equal((await sport(get(parts.join(".")))).status, 401);
    const through = (cookie: string) => proxy(new NextRequest("http://localhost/api/sport", { headers: { cookie } })).status;
    assert.deepEqual([through(ann.cookie), through(parts.join(".")), through("")], [200, 401, 401]);
    assert.equal((await accountAction(post({ action: "reset_code", id: "x" }, ann.cookie))).status, 403);
    // A family that names another family's id still only reaches itself.
    assert.equal((await accountAction(post({ action: "delete_family", id: bob.who.familyId, confirm: "no" }, ann.cookie))).status, 400);
    assert.ok(familyIds().includes(bob.who.familyId));
  });
});

describe("invites and passwords", () => {
  const form = { email: "cat@example.com", name: "Cat", password: "long enough pw", consent: true };
  it("works once, needs consent and a real password, and can add an adult to the same family", async () => {
    const code = createInvite({ familyId: OWNER });
    assert.equal((await join(post({ ...form, code, consent: false }))).status, 400);
    assert.equal((await join(post({ ...form, code, password: "short" }))).status, 400);
    assert.equal((await join(post({ ...form, code: "guess" }))).status, 400);
    assert.equal((await join(post({ ...form, code }))).status, 200);
    assert.equal((await join(post({ ...form, email: "dan@example.com", code }))).status, 400);
    assert.throws(() => createInviteExpired(), /out of date/);
    const second = (await (await accountAction(post({ action: "invite" }, ann.cookie))).json()).code;
    const amy = await join(post({ ...form, email: "amy@example.com", name: "Amy", code: second }));
    assert.match(await (await sport(get(cookieOf(amy)))).text(), /annkid/);
  });
  function createInviteExpired() {
    const code = createInvite({ familyId: OWNER }, Date.now() - 8 * 24 * 60 * 60_000);
    redeem({ ...form, email: "eve@example.com", code });
  }
  it("stores no readable password or code, slows down guessing, and a reset ends old sessions", async () => {
    assert.doesNotMatch(readFileSync(path.join(dir, "accounts.json"), "utf8"), /correct horse|long enough/);
    const enter = (password: string) => login(post({ email: "cat@example.com", password }));
    const old = cookieOf(await enter(form.password));
    const id = signIn("cat@example.com", form.password) as { id: string };
    for (let i = 0; i < 5; i++) assert.equal((await enter("wrong password")).status, 401);
    assert.equal((await enter(form.password)).status, 429);
    const owner = cookieOf(await login(post({ token: TOKEN })));
    const { code } = await (await accountAction(post({ action: "reset_code", id: id.id }, owner))).json();
    assert.equal((await join(post({ code, email: "ann@example.com", password: "brand new password" }))).status, 400);
    assert.equal((await join(post({ code, email: "cat@example.com", password: "brand new password" }))).status, 200);
    assert.equal((await sport(get(old))).status, 401);
    assert.equal((await enter("brand new password")).status, 200);
    assert.equal(accountById(id.id)!.session, 2);
  });
});

describe("privacy", () => {
  it("deleting a player removes their photos and stats and keeps the match", async () => {
    const files = fill(ann.who, "two");
    assert.equal((await accountAction(post({ action: "delete_player", id: "p-two" }, ann.cookie))).status, 200);
    const state = inFamily(ann.who, () => getSportState());
    assert.equal(existsSync(files.picture), false); assert.equal(existsSync(files.clip), true);
    assert.doesNotMatch(JSON.stringify([state.players, state.events, state.follows, state.playerPhotos]), /p-two/);
    assert.ok(state.matches.some((row) => row.id === "m-two"));
  });
  it("deleting a match removes the file and everything about it, never a file outside the family's folder", async () => {
    const files = fill(ann.who, "three"), outside = path.join(dir, "keep-me.txt");
    writeFileSync(outside, "not theirs");
    inFamily(ann.who, () => mutateSport((state) => { state.reels.push({ id: "r", matchId: "m-three", playerId: "p-three", outputPath: outside } as never); }));
    assert.equal((await accountAction(post({ action: "delete_match", id: "m-three" }, ann.cookie))).status, 200);
    assert.equal(existsSync(files.clip), false); assert.equal(existsSync(outside), true);
    assert.doesNotMatch(readFileSync(inFamily(ann.who, sportDataFile), "utf8"), /m-three|v-three/);
  });
  it("deletes old games only after the time the family chose", () => {
    fill(bob.who, "old");
    inFamily(bob.who, () => {
      assert.deepEqual(expireMatches(30), []);
      assert.deepEqual(expireMatches(30, Date.now() + 31 * 24 * 60 * 60_000).sort(), ["m-bobkid", "m-old"]);
    });
    assert.ok(inFamily(ann.who, () => getSportState().matches.some((row) => row.id === "m-annkid")));
  });
  it("exports without file paths, and logs who did what without names", async () => {
    const text = await (await account(get(ann.cookie, "?export=1"))).text();
    assert.match(text, /annkid/); assert.equal(text.includes(dir), false);
    const log = readFileSync(path.join(dir, "access-log.jsonl"), "utf8");
    for (const kind of ["JOINED", "SIGN_IN", "VIDEO_OPENED", "PHOTO_OPENED", "PLAYER_DELETED", "MATCH_DELETED", "DATA_EXPORTED"]) assert.match(log, new RegExp(kind));
    assert.doesNotMatch(log, /example\.com|annkid@|correct horse/);
    const mine = (await (await account(get(bob.cookie))).json()).log as { kind: string }[];
    assert.equal(mine.some((row) => row.kind === "DATA_EXPORTED"), false);
  });
  it("deleting a family removes its folder and ends its sessions, and leaves the others", async () => {
    assert.equal((await accountAction(post({ action: "delete_family", confirm: "DELETE" }, ann.cookie))).status, 200);
    assert.equal(existsSync(familyFolder(ann.who.familyId)), false);
    assert.equal((await sport(get(ann.cookie))).status, 401);
    assert.equal((await sport(get(bob.cookie))).status, 200);
    assert.equal(signIn("ann@example.com", "correct horse ann"), "invalid");
  });
});
