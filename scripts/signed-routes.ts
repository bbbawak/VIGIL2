/** Test scripts call routes without a browser. This signs each call in as the owner, the way the login page would. */
import { SESSION_COOKIE, sessionValue } from "../src/lib/auth";
type Route<A extends unknown[]> = (request: Request, ...rest: A) => Promise<Response>;
export function asOwner<A extends unknown[]>(route: Route<A>) {
  return (request: Request = new Request("http://localhost/api/sport"), ...rest: A) => {
    process.env.VIGIL_OPERATOR_TOKEN ||= "test-script-operator-token-0123456789abcdef";
    const headers = new Headers(request.headers);
    if (!headers.has("cookie")) headers.set("cookie", `${SESSION_COOKIE}=${sessionValue()}`);
    return route(new Request(request, { headers }), ...rest);
  };
}
