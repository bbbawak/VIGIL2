/** Same-origin path only. Blocks open redirects and /login → /login loops. */
export function safeNextPath(value?: string | null) {
  if (!value) return "/";
  const next = value.trim();
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  if (next.startsWith("/login") || next.includes("://") || next.includes("\\")) return "/";
  return next;
}
