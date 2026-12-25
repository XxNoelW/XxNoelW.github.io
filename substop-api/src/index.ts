import { newSessionToken, sha256Hex } from "./password.ts";
import { deleteSubstopUser } from "./delete-user.ts";
import { CATALOG_CHECKED, recommend } from "./recommend.ts";
import { ApiError } from "./errors.ts";
import { parseReminders, saveReminders, sendAddedEmail, sendDueReminders } from "./reminders.ts";

const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 10;
const BODY_LIMIT = 4096;

const ALLOWED_ORIGINS = new Set([
  "https://xxnoelw.github.io",
  "https://substop.net",
]);

const MESSAGES: Record<string, string> = {
  invalid_json: "A kérés nem érvényes JSON.",
  invalid_email: "Érvénytelen e-mail-cím.",
  password_too_short: "A jelszó legalább 8 karakter legyen.",
  password_too_long: "A jelszó legfeljebb 200 karakter lehet.",
  email_taken: "Ez az e-mail-cím már regisztrálva van.",
  invalid_credentials: "Hibás e-mail vagy jelszó.",
  rate_limited: "Túl sok próbálkozás. Próbáld újra később.",
  unauthorized: "Bejelentkezés szükséges.",
  method_not_allowed: "Ez a metódus nem engedélyezett.",
  not_found: "Nincs ilyen végpont.",
  body_too_large: "A kérés túl nagy.",
  internal_error: "Váratlan hiba történt.",
  use_eduw: "A SubStopba most EDUW-fiókkal lehet belépni.",
  eduw_failed: "Az EDUW-belépés nem sikerült. Próbáld újra.",
  eduw_unverified: "Előbb erősítsd meg az e-mail-címed az EDUW-fiókodban.",
  pro_required: "Ehhez SubStop Pro kell.",
};


export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (request.method === "OPTIONS") return empty(204, request);
      const response = await route(request, env, ctx, path);
      return response;
    } catch (error) {
      if (error instanceof ApiError) {
        return json({ error: error.code, message: MESSAGES[error.code] ?? MESSAGES.internal_error }, error.status, request, error.headers);
      }
      console.error(JSON.stringify({
        message: "unhandled error",
        path,
        error: error instanceof Error ? error.message : String(error),
      }));
      return json({ error: "internal_error", message: MESSAGES.internal_error }, 500, request);
    }
  },
  // Every morning: emails for charges tomorrow (free and Pro).
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(sendDueReminders(env));
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, ctx: ExecutionContext, path: string): Promise<Response> {
  // Sign-up and log-in now happen only with EDUW Account (one account for every EDUW site).
  if (path === "/api/register" || path === "/api/login") throw new ApiError(410, "use_eduw");
  if (path === "/api/eduw-login") {
    if (request.method !== "POST") throw new ApiError(405, "method_not_allowed");
    return eduwLogin(request, env);
  }
  if (path === "/api/logout") {
    if (request.method !== "POST") throw new ApiError(405, "method_not_allowed");
    return logout(request, env);
  }
  if (path === "/api/reminders") {
    if (request.method !== "PUT") throw new ApiError(405, "method_not_allowed");
    return putReminders(request, env);
  }
  if (path === "/api/me") {
    if (request.method !== "GET") throw new ApiError(405, "method_not_allowed");
    return me(request, env, ctx);
  }
  if (path === "/api/recommend") {
    if (request.method !== "GET") throw new ApiError(405, "method_not_allowed");
    return getRecommendations(request, env);
  }
  throw new ApiError(404, "not_found");
}

// The only addresses EDUW may send people back to for SubStop.
const EDUW_REDIRECTS = ["https://xxnoelw.github.io/substop/", "https://substop.net/"];

type EduwAccount = { id: string; email: string; email_verified: boolean; name: string };

// "Continue with EDUW": the browser brings a one-time code from the EDUW Account
// page; we swap it (with the PKCE verifier) for the person's details, then sign
// them in to SubStop with a normal SubStop session.
async function eduwLogin(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  if (!body || typeof body !== "object") throw new ApiError(400, "invalid_json");
  const { code, code_verifier: verifier, redirect_uri: redirectUri } = body as Record<string, unknown>;
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{20,200}$/.test(code)) throw new ApiError(400, "eduw_failed");
  if (typeof verifier !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) throw new ApiError(400, "eduw_failed");
  if (typeof redirectUri !== "string" || !(EDUW_REDIRECTS.some((r) => redirectUri.startsWith(r)) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(redirectUri))) {
    throw new ApiError(400, "eduw_failed");
  }
  await consumeRateLimit(env, "eduw", request, "-");

  const data = await env.ACCOUNTS.exchange({ client_id: "substop", code, code_verifier: verifier, redirect_uri: redirectUri });
  const account = data?.account;
  if (!account || typeof account.id !== "string") throw new ApiError(401, "eduw_failed");
  const email = normalizeEmail(account.email);
  if (!email) throw new ApiError(401, "eduw_failed");
  if (!account.email_verified) throw new ApiError(403, "eduw_unverified");

  const now = Date.now();
  let user = await env.DB.prepare("SELECT id, email FROM users WHERE eduw_id = ?").bind(account.id).first<{ id: string; email: string }>();
  if (!user) {
    // Same (verified) email already has a SubStop account: link them, keep its data.
    const existing = await env.DB.prepare("SELECT id, email, eduw_id FROM users WHERE email_normalized = ?").bind(email).first<{ id: string; email: string; eduw_id: string | null }>();
    if (existing) {
      // Linked to a different EDUW Account: never hand it over while that account
      // exists. If it was deleted, its leftovers go and this person starts fresh.
      if (existing.eduw_id && existing.eduw_id !== account.id) {
        if (await env.ACCOUNTS.exists(existing.eduw_id)) throw new ApiError(409, "eduw_failed");
        await deleteSubstopUser(env, existing.id);
      } else {
        await env.DB.prepare("UPDATE users SET eduw_id = ? WHERE id = ? AND eduw_id IS NULL").bind(account.id, existing.id).run();
        user = { id: existing.id, email: existing.email };
      }
    }
    if (!user) {
      const id = crypto.randomUUID();
      try {
        await env.DB.prepare(
          "INSERT INTO users (id, email, email_normalized, password_hash, password_salt, created_at, eduw_id) VALUES (?, ?, ?, '', '', ?, ?)",
        ).bind(id, email, email, now, account.id).run();
      } catch (error) {
        if (isUniqueViolation(error)) throw new ApiError(409, "eduw_failed");
        throw error;
      }
      user = { id, email };
    }
  }

  const token = newSessionToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?").bind(user.id, now),
    env.DB.prepare(
      "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), user.id, await sha256Hex(token), now + SESSION_MS, now),
  ]);
  console.log(JSON.stringify({ message: "eduw login ok" }));
  return json({ token, email: user.email, ...(await planFlags(env, account.id)) }, 200, request);
}

async function logout(request: Request, env: Env): Promise<Response> {
  const token = bearerToken(request);
  if (!token) throw new ApiError(401, "unauthorized");
  const tokenHash = await sha256Hex(token);
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
  return empty(204, request);
}

async function me(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const token = bearerToken(request);
  if (!token) throw new ApiError(401, "unauthorized");
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT users.email AS email, users.eduw_id AS eduw_id, sessions.expires_at AS expires_at
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ?`,
  ).bind(tokenHash).first<{ email: string; eduw_id: string | null; expires_at: number }>();
  const now = Date.now();
  if (!row || row.expires_at <= now) {
    if (row) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    throw new ApiError(401, "unauthorized");
  }
  // Counts as a visit on the PayHub Accounts tab (same visit within 30 minutes).
  if (row.eduw_id) ctx.waitUntil(env.ACCOUNTS.seen(row.eduw_id, "substop").catch(() => {}));
  return json({ email: row.email, ...(await planFlags(env, row.eduw_id)) }, 200, request);
}

// SubStop Pro: bought on its own, or included in EDUW Plus, Max or Ultra.
// member: any EDUW membership (Plus, Max or Ultra) — unlocks the Recommended tab.
async function planFlags(env: Env, eduwId: string | null): Promise<{ pro: boolean; member: boolean }> {
  if (!eduwId) return { pro: false, member: false };
  try {
    const plan = await env.ACCOUNTS.plan(eduwId);
    return { pro: !!plan?.unlocks?.includes("substop"), member: !!plan?.member };
  } catch {
    return { pro: false, member: false };
  }
}

async function hasPro(env: Env, eduwId: string | null): Promise<boolean> {
  return (await planFlags(env, eduwId)).pro;
}

// GET /api/recommend?q=zene&min=0&max=4000&currency=HUF — EDUW members only.
async function getRecommendations(request: Request, env: Env): Promise<Response> {
  const user = await sessionUser(request, env);
  if (!(await planFlags(env, user.eduw_id)).member) throw new ApiError(403, "member_required");
  const params = new URL(request.url).searchParams;
  const num = (v: string | null) => {
    const n = v ? Number(String(v).replace(",", ".")) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const found = recommend(params.get("q") || "", { min: num(params.get("min")), max: num(params.get("max")), currency: params.get("currency") || "USD" });
  return json({ ...found, checked: CATALOG_CHECKED }, 200, request);
}

async function sessionUser(request: Request, env: Env): Promise<{ id: string; eduw_id: string | null }> {
  const token = bearerToken(request);
  if (!token) throw new ApiError(401, "unauthorized");
  const row = await env.DB.prepare(
    `SELECT users.id AS id, users.eduw_id AS eduw_id FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
  ).bind(await sha256Hex(token), Date.now()).first<{ id: string; eduw_id: string | null }>();
  if (!row) throw new ApiError(401, "unauthorized");
  return row;
}

const FREE_LIMIT = 5;

async function putReminders(request: Request, env: Env): Promise<Response> {
  const user = await sessionUser(request, env);
  const subs = parseReminders(await readJson(request, 120_000));
  // Free keeps reminders for its 5 subscriptions; Pro for all of them.
  const kept = (await hasPro(env, user.eduw_id)) ? subs : subs.slice(0, FREE_LIMIT);
  const added = await saveReminders(env, user.id, kept);
  let emailed = false;
  if (added.length && user.eduw_id) {
    try {
      emailed = await sendAddedEmail(env, user.id, user.eduw_id, added);
    } catch (error) {
      console.error(JSON.stringify({ message: "added email failed", error: error instanceof Error ? error.message : String(error) }));
    }
  }
  return json({ ok: true, count: kept.length, emailed }, 200, request);
}

async function readJson(request: Request, limit = BODY_LIMIT): Promise<unknown> {
  const raw = await request.text();
  if (raw.length > limit) throw new ApiError(413, "body_too_large");
  if (!raw.trim()) throw new ApiError(400, "invalid_json");
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ApiError(400, "invalid_json");
  }
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 6 || trimmed.length > 120) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
  if (/[<>]/.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header);
  return match ? match[1] : null;
}

function clientIp(request: Request): string {
  const cf = request.headers.get("CF-Connecting-IP");
  if (cf && cf.trim()) return cf.trim().slice(0, 80);
  return "local";
}

async function consumeRateLimit(env: Env, action: "eduw", request: Request, email: string): Promise<void> {
  const now = Date.now();
  const bucket = await sha256Hex(`${action}|${clientIp(request)}|${email}`);
  const windowStartLimit = now - RATE_WINDOW_MS;
  await env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(windowStartLimit).run();
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, attempts, window_start) VALUES (?1, 1, ?2)
     ON CONFLICT(bucket) DO UPDATE SET
       attempts = CASE WHEN rate_limits.window_start <= ?3 THEN 1 ELSE rate_limits.attempts + 1 END,
       window_start = CASE WHEN rate_limits.window_start <= ?3 THEN ?2 ELSE rate_limits.window_start END
     RETURNING attempts, window_start`,
  ).bind(bucket, now, windowStartLimit).first<{ attempts: number; window_start: number }>();
  if (!row) throw new ApiError(500, "internal_error");
  if (row.attempts > RATE_MAX_ATTEMPTS) {
    const retryAfter = Math.max(1, Math.ceil((row.window_start + RATE_WINDOW_MS - now) / 1000));
    const headers = new Headers({ "Retry-After": String(retryAfter) });
    console.log(JSON.stringify({ message: "rate limited", action }));
    throw new ApiError(429, "rate_limited", headers);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return null;
}

function corsHeaders(request: Request): Headers {
  const headers = new Headers();
  const origin = allowedOrigin(request.headers.get("Origin"));
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

function json(body: unknown, status: number, request: Request, extra?: Headers): Response {
  const headers = corsHeaders(request);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  extra?.forEach((value, key) => headers.set(key, value));
  return new Response(JSON.stringify(body), { status, headers });
}

function empty(status: number, request: Request): Response {
  const headers = corsHeaders(request);
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status, headers });
}
