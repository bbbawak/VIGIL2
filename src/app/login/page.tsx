"use client";
import Link from "next/link";
import { useState } from "react";

export default function Login() {
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function enter(body: Record<string, string>) {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Unable to sign in.");
      window.location.assign("/sport/film");
    } catch (e) { setError(e instanceof Error ? e.message : "Sign-in failed"); } finally { setBusy(false); }
  }
  return (
    <main className="login">
      <div className="login-card">
        <h1>VIGIL2</h1>
        <p>Private soccer analysis · player studio</p>
        <form onSubmit={(e) => { e.preventDefault(); void enter({ email, password }); }}>
          <h2>Families</h2>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button disabled={busy}>Continue</button>
          <p><Link href="/join">I have an invite or reset code</Link></p>
        </form>
        <form onSubmit={(e) => { e.preventDefault(); void enter({ token }); }}>
          <h2>Owner</h2>
          <label htmlFor="token">Operator access token</label>
          <input id="token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} required />
          <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </main>
  );
}
