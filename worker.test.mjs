import assert from "node:assert/strict";
import { after, test } from "node:test";
import worker from "./worker.mjs";

const origin = "https://reelwave.test";
const env = {
  APP_ORIGIN: origin,
  GITHUB_CLIENT_ID: "test-client-id",
  GITHUB_CLIENT_SECRET: "test-client-secret",
  SESSION_SECRET: "s".repeat(64),
  ASSETS: { fetch: async () => new Response("static asset") }
};
const originalFetch = globalThis.fetch;

after(() => {
  globalThis.fetch = originalFetch;
});

test("login starts an OAuth flow with random state and a secure state cookie", async () => {
  const response = await worker.fetch(new Request(`${origin}/auth/github`), env);
  const authorization = new URL(response.headers.get("Location"));
  const stateCookie = response.headers.get("Set-Cookie");

  assert.equal(response.status, 302);
  assert.equal(authorization.origin, "https://github.com");
  assert.equal(authorization.pathname, "/login/oauth/authorize");
  assert.equal(authorization.searchParams.get("client_id"), env.GITHUB_CLIENT_ID);
  assert.equal(authorization.searchParams.get("redirect_uri"), `${origin}/auth/callback`);
  assert.equal(authorization.searchParams.get("scope"), "read:user");
  assert.match(stateCookie, /HttpOnly/);
  assert.match(stateCookie, /Secure/);
  assert.match(stateCookie, /SameSite=Lax/);
});

test("API rejects unsigned sessions and requests from another origin", async () => {
  const unauthenticated = await worker.fetch(new Request(`${origin}/api/me`), env);
  const wrongOrigin = await worker.fetch(new Request("https://attacker.test/api/me"), env);

  assert.equal(unauthenticated.status, 401);
  assert.deepEqual(await unauthenticated.json(), { user: null });
  assert.equal(wrongOrigin.status, 400);
});

test("callback verifies state, exchanges the code, and issues a signed profile session", async () => {
  const login = await worker.fetch(new Request(`${origin}/auth/github`), env);
  const state = login.headers.get("Set-Cookie").match(/reelwave_oauth_state=([^;]+)/)[1];
  globalThis.fetch = async (url, options) => {
    if (String(url).includes("/access_token")) {
      const requestBody = JSON.parse(options.body);
      assert.equal(requestBody.client_secret, env.GITHUB_CLIENT_SECRET);
      return Response.json({ access_token: "temporary-token" });
    }
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer temporary-token");
    return Response.json({ id: 42, login: "jamie", name: "Jamie Parker" });
  };

  const invalidState = await worker.fetch(new Request(
    `${origin}/auth/callback?code=code&state=wrong`,
    { headers: { Cookie: `reelwave_oauth_state=${state}` } }
  ), env);
  assert.equal(new URL(invalidState.headers.get("Location")).searchParams.get("auth_error"), "invalid_state");

  const callback = await worker.fetch(new Request(
    `${origin}/auth/callback?code=code&state=${state}`,
    { headers: { Cookie: `reelwave_oauth_state=${state}` } }
  ), env);
  const sessionCookie = callback.headers.getSetCookie().find((cookie) => cookie.startsWith("reelwave_session="));
  const session = sessionCookie.match(/reelwave_session=([^;]+)/)[1];
  const me = await worker.fetch(new Request(`${origin}/api/me`, {
    headers: { Cookie: `reelwave_session=${session}` }
  }), env);

  assert.equal(callback.status, 302);
  assert.match(sessionCookie, /HttpOnly/);
  assert.match(sessionCookie, /Secure/);
  assert.deepEqual((await me.json()).user, { id: "42", login: "jamie", name: "Jamie Parker" });

  const logout = await worker.fetch(new Request(`${origin}/auth/logout`), env);
  assert.ok(logout.headers.getSetCookie().some((cookie) => cookie.startsWith("reelwave_session=;")));
});
