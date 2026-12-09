import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "./index.ts";

// Small D1 stand-in on top of node:sqlite.
function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_eduw_account.sql"]) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    run: async () => { db.prepare(sql).run(...(args as never[])); return { success: true }; },
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
  });
  return { raw: db, prepare: (sql: string) => stmt(sql), batch: async (list: { run: () => Promise<unknown> }[]) => { for (const s of list) await s.run(); return []; } };
}

function makeEnv(reply: { status: number; body: unknown }) {
  const calls: unknown[] = [];
  const DB = makeDb();
  const mails: { subject: string }[] = [];
  const MAILER = { send: async (m: { subject: string }) => { mails.push(m); return { from: "test" }; } };
  const PAYHUB = { fetch: async (_url: string, init: RequestInit) => { calls.push(JSON.parse(String(init.body))); return new Response(JSON.stringify(reply.body), { status: reply.status }); } };
  return { env: { DB, PAYHUB, MAILER } as unknown as Env, calls, DB, mails };
}

const pending: Promise<unknown>[] = [];
const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); }, passThroughOnException() {} } as unknown as ExecutionContext;
const settle = () => Promise.all(pending.splice(0));
const good = { code: "c".repeat(43), code_verifier: "v".repeat(43), redirect_uri: "https://xxnoelw.github.io/substop/" };
const post = (body: unknown) => new Request("https://api/api/eduw-login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://xxnoelw.github.io" }, body: JSON.stringify(body) });
const acct = (id: string, email: string, verified = true) => ({ status: 200, body: { account: { id, email, email_verified: verified, name: "N" } } });

test("new EDUW person gets a SubStop account and a working session", async () => {
  const { env, calls, DB, mails } = makeEnv(acct("A1", "New@Example.com"));
  const res = await worker.fetch(post(good), env, ctx);
  await settle();
  assert.match(mails[0].subject, /Welcome to SubStop/);
  assert.equal(res.status, 200);
  const data = await res.json() as { token: string; email: string };
  assert.equal(data.email, "new@example.com");
  assert.deepEqual(calls[0], { client_id: "substop", ...good });
  const me = await worker.fetch(new Request("https://api/api/me", { headers: { Authorization: `Bearer ${data.token}` } }), env, ctx);
  assert.equal(me.status, 200);
  // No password: password login must fail.
  const login = await worker.fetch(new Request("https://api/api/login", { method: "POST", body: JSON.stringify({ email: "new@example.com", password: "whatever123" }) }), env, ctx);
  assert.equal(login.status, 401);
  assert.equal((DB.raw.prepare("SELECT COUNT(*) n FROM users").get() as { n: number }).n, 1);
});

test("existing SubStop user with the same email is linked, not duplicated", async () => {
  const { env, DB, mails } = makeEnv(acct("A2", "old@example.com"));
  const reg = await worker.fetch(new Request("https://api/api/register", { method: "POST", body: JSON.stringify({ email: "old@example.com", password: "password123" }) }), env, ctx);
  assert.equal(reg.status, 201);
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 200);
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 200);
  await settle();
  assert.deepEqual(mails.map((m) => /Welcome/.test(m.subject) ? "welcome" : "signin"), ["welcome", "signin", "signin"]);
  const rows = DB.raw.prepare("SELECT eduw_id FROM users").all() as { eduw_id: string }[];
  assert.deepEqual(rows.map((r) => r.eduw_id), ["A2"]);
});

test("account linked to another EDUW id is not handed over", async () => {
  const { env, DB } = makeEnv(acct("A3", "x@example.com"));
  DB.raw.prepare("INSERT INTO users (id,email,email_normalized,password_hash,password_salt,created_at,eduw_id) VALUES ('u','x@example.com','x@example.com','','',0,'OTHER')").run();
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 409);
});

test("unverified EDUW email is refused", async () => {
  const { env } = makeEnv(acct("A4", "u@example.com", false));
  const res = await worker.fetch(post(good), env, ctx);
  assert.equal(res.status, 403);
  assert.equal((await res.json() as { error: string }).error, "eduw_unverified");
});

test("bad code from EDUW is refused", async () => {
  const { env } = makeEnv({ status: 400, body: { error: "invalid_grant" } });
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 401);
});

test("foreign redirect address is refused before asking EDUW", async () => {
  const { env, calls } = makeEnv(acct("A5", "a@example.com"));
  const res = await worker.fetch(post({ ...good, redirect_uri: "https://evil.example/substop/" }), env, ctx);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});
