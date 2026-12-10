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

type Reply = { error?: string; account?: { id: string; email: string; email_verified: boolean; name: string } };

function makeEnv(reply: Reply) {
  const calls: unknown[] = [];
  const seen: [string, string][] = [];
  const DB = makeDb();
  const ACCOUNTS = {
    exchange: async (body: unknown) => { calls.push(body); return reply; },
    seen: async (id: string, site: string) => { seen.push([id, site]); },
  };
  return { env: { DB, ACCOUNTS } as unknown as Env, calls, seen, DB };
}

const pending: Promise<unknown>[] = [];
const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); }, passThroughOnException() {} } as unknown as ExecutionContext;
const settle = () => Promise.all(pending.splice(0));
const good = { code: "c".repeat(43), code_verifier: "v".repeat(43), redirect_uri: "https://xxnoelw.github.io/substop/" };
const post = (body: unknown) => new Request("https://api/api/eduw-login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://xxnoelw.github.io" }, body: JSON.stringify(body) });
const acct = (id: string, email: string, verified = true): Reply => ({ account: { id, email, email_verified: verified, name: "N" } });

test("new EDUW person gets a SubStop account, a working session, and visits are counted", async () => {
  const { env, calls, seen, DB } = makeEnv(acct("A1", "New@Example.com"));
  const res = await worker.fetch(post(good), env, ctx);
  assert.equal(res.status, 200);
  const data = await res.json() as { token: string; email: string };
  assert.equal(data.email, "new@example.com");
  assert.deepEqual(calls[0], { client_id: "substop", ...good });
  const me = await worker.fetch(new Request("https://api/api/me", { headers: { Authorization: `Bearer ${data.token}` } }), env, ctx);
  await settle();
  assert.equal(me.status, 200);
  assert.deepEqual(seen, [["A1", "substop"]]);
  assert.equal((DB.raw.prepare("SELECT COUNT(*) n FROM users").get() as { n: number }).n, 1);
});

test("SubStop's own sign-up and password log-in are switched off", async () => {
  const { env } = makeEnv(acct("A0", "x@example.com"));
  for (const path of ["/api/register", "/api/login"]) {
    const res = await worker.fetch(new Request(`https://api${path}`, { method: "POST", body: JSON.stringify({ email: "x@example.com", password: "password123" }) }), env, ctx);
    assert.equal(res.status, 410);
    assert.equal((await res.json() as { error: string }).error, "use_eduw");
  }
});

test("the same EDUW person always gets the same SubStop account", async () => {
  const { env, DB } = makeEnv(acct("A2", "old@example.com"));
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 200);
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 200);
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
  const { env } = makeEnv({ error: "invalid_grant" });
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 401);
});

test("foreign redirect address is refused before asking EDUW", async () => {
  const { env, calls } = makeEnv(acct("A5", "a@example.com"));
  const res = await worker.fetch(post({ ...good, redirect_uri: "https://evil.example/substop/" }), env, ctx);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});
