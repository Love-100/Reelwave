const SESSION_COOKIE = "reelwave_session";
const STATE_COOKIE = "reelwave_oauth_state";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
const STATE_SECONDS = 60 * 10;

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function cookieValue(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  for (const cookie of cookies.split(";")) {
    const separator = cookie.indexOf("=");
    if (separator < 0) continue;
    if (cookie.slice(0, separator).trim() === name) return cookie.slice(separator + 1).trim();
  }
  return "";
}

function cookieHeader(name, value, maxAge, secure) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(value) {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function importSigningKey(secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters.");
  }
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function createSession(user, secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: String(user.id),
    login: user.login,
    name: typeof user.name === "string" ? user.name : "",
    exp: now + SESSION_SECONDS
  };
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importSigningKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(signature))}`;
}

async function readSession(value, secret) {
  if (!value || value.length > 4096) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  try {
    const key = await importSigningKey(secret);
    const payloadBytes = fromBase64Url(parts[0]);
    const signature = fromBase64Url(parts[1]);
    const valid = await crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(parts[0]));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (typeof payload.login !== "string" || typeof payload.exp !== "number" || payload.exp <= Date.now() / 1000) {
      return null;
    }
    return { login: payload.login, name: payload.name, id: payload.sub };
  } catch {
    return null;
  }
}

function appOrigin(env) {
  if (typeof env.APP_ORIGIN !== "string") throw new Error("APP_ORIGIN is not configured.");
  const parsed = new URL(env.APP_ORIGIN);
  if (parsed.origin !== env.APP_ORIGIN || (parsed.protocol !== "https:" && parsed.hostname !== "localhost")) {
    throw new Error("APP_ORIGIN must be an HTTPS origin (localhost is allowed for development).");
  }
  return parsed.origin;
}

function isAllowedOrigin(request, origin) {
  return new URL(request.url).origin === origin;
}

function redirectWithError(origin, reason, secure) {
  const target = new URL("/", origin);
  target.searchParams.set("auth_error", reason);
  const headers = new Headers({ Location: target.href, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookieHeader(STATE_COOKIE, "", 0, secure));
  return new Response(null, { status: 302, headers });
}

function methodNotAllowed(allow) {
  return new Response("Method not allowed", {
    status: 405,
    headers: { Allow: allow, "Content-Type": "text/plain; charset=utf-8" }
  });
}

async function startGitHubLogin(request, env) {
  let origin;
  try {
    origin = appOrigin(env);
  } catch {
    return new Response("GitHub sign-in is not configured.", { status: 503 });
  }
  if (!isAllowedOrigin(request, origin)) return new Response("Invalid app origin.", { status: 400 });
  if (!env.GITHUB_CLIENT_ID) return redirectWithError(origin, "configuration", origin.startsWith("https:"));

  const stateBytes = crypto.getRandomValues(new Uint8Array(32));
  const state = toBase64Url(stateBytes);
  const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  authorizeUrl.searchParams.set("redirect_uri", new URL("/auth/callback", origin).href);
  authorizeUrl.searchParams.set("scope", "read:user");
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("allow_signup", "true");

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorizeUrl.href,
      "Cache-Control": "no-store",
      "Set-Cookie": cookieHeader(STATE_COOKIE, state, STATE_SECONDS, origin.startsWith("https:"))
    }
  });
}

async function finishGitHubLogin(request, env) {
  let origin;
  try {
    origin = appOrigin(env);
  } catch {
    return new Response("GitHub sign-in is not configured.", { status: 503 });
  }
  const secure = origin.startsWith("https:");
  if (!isAllowedOrigin(request, origin)) return new Response("Invalid app origin.", { status: 400 });

  const url = new URL(request.url);
  if (url.searchParams.has("error")) return redirectWithError(origin, "access_denied", secure);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = cookieValue(request, STATE_COOKIE);
  if (!code || !state || !expectedState || state.length > 256 || state !== expectedState) {
    return redirectWithError(origin, "invalid_state", secure);
  }
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET) {
    return redirectWithError(origin, "configuration", secure);
  }

  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: new URL("/auth/callback", origin).href
      })
    });
    if (!tokenResponse.ok) throw new Error(`GitHub token exchange returned ${tokenResponse.status}.`);
    const tokenBody = await tokenResponse.json();
    if (typeof tokenBody.access_token !== "string") throw new Error("GitHub did not return an access token.");

    const profileResponse = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${tokenBody.access_token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Reelwave"
      }
    });
    if (!profileResponse.ok) throw new Error(`GitHub profile request returned ${profileResponse.status}.`);
    const profile = await profileResponse.json();
    if ((typeof profile.id !== "number" && typeof profile.id !== "string") || typeof profile.login !== "string") {
      throw new Error("GitHub returned an invalid profile.");
    }

    const session = await createSession(profile, env.SESSION_SECRET);
    const headers = new Headers({
      Location: new URL("/", origin).href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer"
    });
    headers.append("Set-Cookie", cookieHeader(SESSION_COOKIE, session, SESSION_SECONDS, secure));
    headers.append("Set-Cookie", cookieHeader(STATE_COOKIE, "", 0, secure));
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error("GitHub OAuth callback failed:", error);
    return redirectWithError(origin, "unavailable", secure);
  }
}

async function getCurrentUser(request, env) {
  let origin;
  try {
    origin = appOrigin(env);
  } catch {
    return jsonResponse({ error: "GitHub sign-in is not configured." }, 503);
  }
  if (!isAllowedOrigin(request, origin)) return jsonResponse({ error: "Invalid app origin." }, 400);
  const user = await readSession(cookieValue(request, SESSION_COOKIE), env.SESSION_SECRET);
  return user ? jsonResponse({ user }) : jsonResponse({ user: null }, 401);
}

function logout(request, env) {
  let origin;
  try {
    origin = appOrigin(env);
  } catch {
    return new Response("GitHub sign-in is not configured.", { status: 503 });
  }
  if (!isAllowedOrigin(request, origin)) return new Response("Invalid app origin.", { status: 400 });
  const secure = origin.startsWith("https:");
  const headers = new Headers({ Location: new URL("/", origin).href, "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookieHeader(SESSION_COOKIE, "", 0, secure));
  headers.append("Set-Cookie", cookieHeader(STATE_COOKIE, "", 0, secure));
  return new Response(null, { status: 302, headers });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/auth/github") {
      return request.method === "GET" ? startGitHubLogin(request, env) : methodNotAllowed("GET");
    }
    if (pathname === "/auth/callback") {
      return request.method === "GET" ? finishGitHubLogin(request, env) : methodNotAllowed("GET");
    }
    if (pathname === "/auth/logout") {
      return request.method === "GET" ? logout(request, env) : methodNotAllowed("GET");
    }
    if (pathname === "/api/me") {
      return request.method === "GET" ? getCurrentUser(request, env) : methodNotAllowed("GET");
    }
    return env.ASSETS.fetch(request);
  }
};
