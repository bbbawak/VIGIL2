import assert from "node:assert/strict";
import { it } from "node:test";
import { isSameOrigin } from "../src/lib/same-origin";
const check = (origin: string | undefined, host: string, extra: Record<string, string> = {}, configured?: string) =>
  isSameOrigin(new Headers({ host, ...(origin ? { origin } : {}), ...extra }), configured);
it("accepts the app opened at either local address", () => {
  for (const host of ["127.0.0.1:3019", "localhost:3019", "[::1]:3019"]) assert.equal(check(`http://${host}`, host), true, host);
  assert.equal(check(undefined, "127.0.0.1:3019"), true);
});
it("refuses other sites, other ports, mixed names and rebound public names", () => {
  assert.equal(check("http://evil.example", "127.0.0.1:3019"), false);
  assert.equal(check("http://evil.example:3019", "evil.example:3019"), false);
  assert.equal(check("http://127.0.0.1.evil.example:3019", "127.0.0.1.evil.example:3019"), false);
  assert.equal(check("http://127.0.0.1:4000", "127.0.0.1:3019"), false);
  assert.equal(check("http://localhost:3019", "127.0.0.1:3019"), false);
  assert.equal(check("null", "127.0.0.1:3019"), false);
  assert.equal(check("http://127.0.0.1:3019", "127.0.0.1:3019", { "sec-fetch-site": "cross-site" }), false);
});
it("uses only the configured address when one is set", () => {
  assert.equal(check("http://localhost:5000", "127.0.0.1:5000", {}, "http://localhost:5000"), true);
  assert.equal(check("http://127.0.0.1:5000", "127.0.0.1:5000", {}, "http://localhost:5000"), false);
});
