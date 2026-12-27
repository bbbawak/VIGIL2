"use client";
import { useEffect, useState } from "react";

type Member = { id: string; name: string; email: string };
type Overview = {
  owner: boolean; me: Member | null; members: Member[]; families: { id: string; name: string; members: Member[] }[];
  retentionDays: number | null; storageBytes: number;
  players: { id: string; name: string }[]; matches: { id: string; name: string; videos: number }[];
  log: { at: string; kind: string; by: string }[]; code?: string; signedOut?: boolean; error?: string;
};
const KIND: Record<string, string> = {
  SIGN_IN: "signed in", JOINED: "joined", PASSWORD_RESET: "set a new password", VIDEO_OPENED: "opened a game video", PHOTO_OPENED: "opened a photo",
  HIGHLIGHT_OPENED: "opened a highlight", HIGHLIGHT_DOWNLOADED: "downloaded a highlight", VIDEO_ADDED: "added a game video", PHOTO_ADDED: "added photos",
  MATCH_DELETED: "deleted a game", PLAYER_DELETED: "deleted a player", FAMILY_DELETED: "deleted the family", DATA_EXPORTED: "downloaded the family's data",
  INVITE_CREATED: "made an invite", RETENTION_CHANGED: "changed how long videos are kept", MATCH_EXPIRED: "deleted an old game automatically",
};
const size = (n: number) => (n < 1024 ** 3 ? `${Math.round(n / 1024 ** 2)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`);

/** Who can get in, what is stored, and how to remove it. */
export function AccountDesk() {
  const [data, setData] = useState<Overview | null>(null);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<{ text: string; use: string } | null>(null);
  const [typed, setTyped] = useState("");
  useEffect(() => {
    let alive = true;
    fetch("/api/account", { cache: "no-store" }).then((res) => res.json() as Promise<Overview>).then((row) => { if (alive) { if (row.error) setSaid(row.error); else setData(row); } }).catch(() => { if (alive) setSaid("Your account could not load. Try again."); });
    return () => { alive = false; };
  }, []);
  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true); setSaid("");
    try {
      const res = await fetch("/api/account", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const row = (await res.json()) as Overview;
      if (!res.ok) throw new Error(row.error);
      if (row.signedOut) { window.location.assign("/login"); return; }
      if (row.code) setCode({ text: row.code, use: done }); else setSaid(done);
      setData(row);
    } catch (e) { setSaid(e instanceof Error && e.message ? e.message : "That did not work. Try again."); }
    finally { setBusy(false); }
  }
  const remove = (action: string, row: { id: string; name: string }, what: string) => {
    if (window.confirm(`Delete ${row.name}? This removes ${what} from this computer for good.`)) void send({ action, id: row.id }, `${row.name} was deleted.`);
  };
  if (!data) return <p className="sport-meta" role="status">{said || "Opening your account…"}</p>;
  return (
    <div>
      <h1 style={{ fontFamily: "var(--font-serif), serif", fontSize: "2rem", margin: "0.2rem 0 1rem" }}>Account and privacy</h1>
      {said ? <p role="status" className="sport-banner">{said}</p> : null}
      <section className="sport-card">
        <h2>{data.owner ? "Families" : "Your family"}</h2>
        <p className="sport-meta">{data.owner ? "Each family has its own players, videos and highlights. In the app, nobody sees another family's, and neither do you. Their files are still on this computer, so keep it locked." : "Everyone here can see and change the same players and videos."}</p>
        {(data.owner ? data.families : [{ id: "mine", name: "", members: data.members }]).map((family) => (
          <div key={family.id} style={{ marginTop: ".6rem" }}>
            {family.name ? <strong>{family.name}</strong> : null}
            {family.members.map((row) => (
              <div key={row.id} className="sport-row">
                <span>{row.name} · {row.email}</span>
                {data.owner ? <button type="button" className="sport-chip" disabled={busy} onClick={() => void send({ action: "reset_code", id: row.id }, `Reset code for ${row.name}. It works once, for 24 hours.`)}>Password reset code</button> : null}
              </div>
            ))}
            {data.owner ? <button type="button" className="sport-chip" disabled={busy} onClick={() => { const word = window.prompt(`This deletes every video, photo and account of ${family.name}. Type DELETE to confirm.`); if (word !== null) void send({ action: "delete_family", id: family.id, confirm: word }, "That family was deleted."); }}>Delete this family</button> : null}
          </div>
        ))}
        <button type="button" className="sport-btn" style={{ marginTop: ".8rem" }} disabled={busy} onClick={() => void send({ action: "invite" }, "Invite code. It works once, for 7 days.")}>{data.owner ? "Invite a family" : "Invite another adult"}</button>
        {code ? <p style={{ marginTop: ".6rem" }}>{code.use} They enter it on the Join page: <code style={{ userSelect: "all", overflowWrap: "anywhere" }}>{code.text}</code></p> : null}
      </section>
      <section className="sport-card" style={{ marginTop: "1rem" }}>
        <h2>What is stored</h2>
        <p className="sport-meta">{size(data.storageBytes)} on this computer. Deleting cannot be undone, and does not reach copies you downloaded.</p>
        {data.matches.map((row) => <div key={row.id} className="sport-row"><span>{row.name} · {row.videos ? "has a video" : "no video"}</span><button type="button" className="sport-chip" disabled={busy} aria-label={`Delete game ${row.name}`} onClick={() => remove("delete_match", row, "its video, stats and highlights")}>Delete game</button></div>)}
        {data.players.map((row) => <div key={row.id} className="sport-row"><span>{row.name}</span><button type="button" className="sport-chip" disabled={busy} aria-label={`Delete player ${row.name}`} onClick={() => remove("delete_player", row, "their photos, stats, notes and highlights. Game videos stay until you delete the game")}>Delete player</button></div>)}
        <label className="sport-meta" style={{ display: "block", marginTop: ".8rem" }}>Delete games automatically{" "}
          <select value={data.retentionDays ?? ""} disabled={busy} onChange={(e) => { const days = e.target.value ? Number(e.target.value) : null; if (days === null || window.confirm(`Games added more than ${days} days ago will be deleted, starting within the hour.`)) void send({ action: "retention", days }, "Saved."); }}>
            <option value="">Never, I will delete them</option><option value="30">30 days after adding</option><option value="90">90 days after adding</option><option value="365">1 year after adding</option>
          </select>
        </label>
        <a className="sport-btn is-quiet" style={{ display: "inline-block", marginTop: ".8rem", textDecoration: "none" }} href="/api/account?export=1" download>Download my data</a>
      </section>
      <section className="sport-card" style={{ marginTop: "1rem" }}>
        <h2>Recent activity</h2>
        <p className="sport-meta">Kept for 90 days.</p>
        {data.log.map((row, i) => <div key={row.at + i} className="sport-row"><span>{row.by} {KIND[row.kind] ?? row.kind}</span><span className="sport-meta">{new Date(row.at).toLocaleString()}</span></div>)}
      </section>
      {!data.owner ? (
        <section className="sport-card" style={{ marginTop: "1rem" }}>
          <h2>Leave</h2>
          <button type="button" className="sport-btn is-quiet" disabled={busy} onClick={() => void send({ action: "sign_out_everywhere" }, "")}>Sign out on every device</button>
          <p style={{ marginTop: ".8rem" }}>Delete the whole family: every account, video, photo and highlight.</p>
          <div className="sport-form"><input aria-label="Type DELETE to confirm" placeholder="Type DELETE" value={typed} onChange={(e) => setTyped(e.target.value)} /><button type="button" className="sport-btn" disabled={busy || typed !== "DELETE"} onClick={() => void send({ action: "delete_family", confirm: typed }, "")}>Delete everything</button></div>
        </section>
      ) : null}
    </div>
  );
}
