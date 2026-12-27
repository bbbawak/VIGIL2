"use client";
import Link from "next/link";
import { useState } from "react";

export default function Join() {
  const [form, setForm] = useState({ code: "", name: "", email: "", password: "" });
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const box = (key: keyof typeof form, label: string, extra: Record<string, unknown> = {}) => (
    <>
      <label htmlFor={key}>{label}</label>
      <input id={key} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} required {...extra} />
    </>
  );
  return (
    <main className="login">
      <div className="login-card">
        <h1>Join VIGIL2</h1>
        <form onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError("");
          try {
            const res = await fetch("/api/auth/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, consent }) });
            if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That did not work.");
            window.location.assign("/sport/film");
          } catch (err) { setError(err instanceof Error ? err.message : "That did not work."); } finally { setBusy(false); }
        }}>
          {box("code", "Invite or reset code", { autoComplete: "off" })}
          {box("name", "Your name (leave empty for a reset)", { autoComplete: "name", required: false })}
          {box("email", "Email", { type: "email", autoComplete: "username" })}
          {box("password", "New password, at least 10 characters", { type: "password", autoComplete: "new-password", minLength: 10 })}
          <label className="login-check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> I am 18 or older, and I am the parent or guardian of the children I add, or have their parent&apos;s permission.</label>
          <p>Your videos stay on the computer running this app. Other families cannot open them in the app. The person who runs this computer can reach its files. You can delete everything at any time.</p>
          <button disabled={busy}>{busy ? "Saving…" : "Save and open VIGIL2"}</button>
          <p><Link href="/login">Back to sign in</Link></p>
        </form>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </main>
  );
}
