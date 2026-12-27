import { accessLog, logAccess } from "@sport-vigil/access-log";
import { createInvite, createReset, deleteFamily, familyList, familyMembers, retentionDays, setRetention, signOutEverywhere } from "@sport-vigil/accounts";
import { currentAccount, OWNER } from "@sport-vigil/family";
import { deleteMatch, deletePlayer, exportData, storageUsed } from "@sport-vigil/privacy";
import { getSportState } from "@sport-vigil/store";
import { forAccount } from "@/lib/auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store", ...extra } });

function overview() {
  const { familyId, accountId } = currentAccount(), state = getSportState();
  const members = familyId === OWNER ? [] : familyMembers(familyId);
  return {
    owner: familyId === OWNER,
    me: members.find((row) => row.id === accountId) ?? null,
    members,
    families: familyId === OWNER ? familyList() : [],
    retentionDays: retentionDays(familyId),
    storageBytes: storageUsed(),
    players: state.players.map((row) => ({ id: row.id, name: row.displayName })),
    matches: state.matches.map((row) => ({ id: row.id, name: row.name, videos: row.videoSourceIds.length, createdAt: row.createdAt })),
    log: accessLog(familyId, 50).map((row) => ({ at: row.at, kind: row.kind, by: row.accountId === "worker" ? "VIGIL" : members.find((item) => item.id === row.accountId)?.name ?? (row.accountId === OWNER ? "Owner" : "Someone who left") })),
  };
}
async function get(request: Request) {
  if (new URL(request.url).searchParams.get("export") !== "1") return reply(overview());
  const data = exportData();
  logAccess("DATA_EXPORTED");
  return reply(data, 200, { "Content-Disposition": 'attachment; filename="vigil2-my-data.json"' });
}
async function post(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const { familyId, accountId } = currentAccount(), owner = familyId === OWNER;
  try {
    switch (body.action) {
      case "invite": { const code = createInvite({ familyId }); logAccess("INVITE_CREATED"); return reply({ code, ...overview() }); }
      case "retention": { const days = body.days === null ? null : Number(body.days); setRetention(familyId, days); logAccess("RETENTION_CHANGED"); return reply(overview()); }
      case "delete_match": deleteMatch(String(body.id ?? "")); logAccess("MATCH_DELETED", String(body.id)); return reply(overview());
      case "delete_player": deletePlayer(String(body.id ?? "")); logAccess("PLAYER_DELETED", String(body.id)); return reply(overview());
      case "sign_out_everywhere": if (owner) return reply({ error: "Change the access code to sign the owner out everywhere." }, 400); signOutEverywhere(accountId); return reply({ signedOut: true });
      case "delete_family": {
        // The owner can remove any family. A family can only remove itself, and only with the word typed out.
        const id = owner ? String(body.id ?? "") : familyId;
        if (body.confirm !== "DELETE") return reply({ error: "Type DELETE to confirm." }, 400);
        deleteFamily(id); logAccess("FAMILY_DELETED", undefined, { familyId: id, accountId });
        return reply(owner ? overview() : { signedOut: true });
      }
      case "reset_code": if (!owner) return reply({ error: "Ask the owner of this VIGIL for a reset code." }, 403); return reply({ code: createReset(String(body.id ?? "")), ...overview() });
      default: return reply({ error: "Unknown action" }, 400);
    }
  } catch (error) { return reply({ error: error instanceof Error ? error.message : "That did not work." }, 400); }
}
export const GET = forAccount(get);
export const POST = forAccount(post);
