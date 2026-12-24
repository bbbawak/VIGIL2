const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
/**
 * True when a browser request comes from this app's own page. Next.js reports its own address as
 * "localhost" even when it was opened as 127.0.0.1, so compare with the Host the browser used.
 * Only loopback names count: a public name pointed at this computer must still be refused.
 */
export function isSameOrigin(headers: Headers, configured = process.env.SPORT_VIGIL_PUBLIC_ORIGIN): boolean {
  if (headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = headers.get("origin");
  if (!origin) return true;
  if (configured) return origin === configured;
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && LOOPBACK.includes(url.hostname) && url.origin === origin && url.host === headers.get("host");
  } catch { return false; }
}
