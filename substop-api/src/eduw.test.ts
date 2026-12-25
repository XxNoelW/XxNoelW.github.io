import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "./index.ts";
import { deleteByEduwId } from "./delete-user.ts";

// Small D1 stand-in on top of node:sqlite.
function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const f of ["0001_init.sql", "0002_eduw_account.sql", "0003_reminders.sql"]) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...(args as never[])) ?? null,
    run: async () => { db.prepare(sql).run(...(args as never[])); return { success: true }; },
    all: async () => ({ results: db.prepare(sql).all(...(args as never[])) }),
  });
  return { raw: db, prepare: (sql: string) => stmt(sql), batch: async (list: { run: () => Promise<unknown> }[]) => { for (const s of list) await s.run(); return []; } };
}

type Reply = { error?: string; account?: { id: string; email: string; email_verified: boolean; name: string } };

function makeEnv(reply: Reply, alive: string[] = []) {
  const calls: unknown[] = [];
  const seen: [string, string][] = [];
  const DB = makeDb();
  const ACCOUNTS = {
    exchange: async (body: unknown) => { calls.push(body); return reply; },
    seen: async (id: string, site: string) => { seen.push([id, site]); },
    exists: async (id: string) => alive.includes(id),
    plan: async (id: string) => ({ tier: id.startsWith("MEM") ? "plus" : null, unlocks: id.startsWith("PRO") || id.startsWith("MEM") ? ["substop"] : [], ultra: false, member: id.startsWith("MEM") }),
    notify: async () => ({ sent: true }),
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
  const { env, DB } = makeEnv(acct("A3", "x@example.com"), ["OTHER"]);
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

test("after an EDUW Account is deleted, the same email can sign up again and starts fresh", async () => {
  const { env, DB } = makeEnv(acct("NEW", "x@example.com"));
  DB.raw.prepare("INSERT INTO users (id,email,email_normalized,password_hash,password_salt,created_at,eduw_id) VALUES ('old','x@example.com','x@example.com','','',0,'GONE')").run();
  DB.raw.prepare("INSERT INTO sessions (id,user_id,token_hash,expires_at,created_at) VALUES ('s','old','h',9999999999999,0)").run();
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 200);
  const users = DB.raw.prepare("SELECT id, eduw_id FROM users").all() as { id: string; eduw_id: string }[];
  assert.equal(users.length, 1);
  assert.equal(users[0].eduw_id, "NEW");
  assert.notEqual(users[0].id, "old");
  assert.equal((DB.raw.prepare("SELECT COUNT(*) n FROM sessions WHERE user_id = 'old'").get() as { n: number }).n, 0);
});

test("deleting an EDUW Account removes the SubStop user and sessions", async () => {
  const { env, DB } = makeEnv(acct("D1", "d@example.com"));
  assert.equal((await worker.fetch(post(good), env, ctx)).status, 200);
  assert.equal(await deleteByEduwId(env, "D1"), 1);
  assert.equal((DB.raw.prepare("SELECT COUNT(*) n FROM users").get() as { n: number }).n, 0);
  assert.equal((DB.raw.prepare("SELECT COUNT(*) n FROM sessions").get() as { n: number }).n, 0);
  assert.equal(await deleteByEduwId(env, "D1"), 0);
});

test("free vs Pro: /api/me says pro; both save reminders (free keeps 5) and get the added email", async () => {
  for (const [id, pro] of [["FREE1", false], ["PRO1", true]] as const) {
    const { env } = makeEnv(acct(id, `${id}@example.com`));
    const login = await worker.fetch(post(good), env, ctx);
    const { token, pro: loginPro } = await login.json() as { token: string; pro: boolean };
    assert.equal(loginPro, pro);
    const me = await worker.fetch(new Request("https://api/api/me", { headers: { Authorization: `Bearer ${token}` } }), env, ctx);
    assert.equal(((await me.json()) as { pro: boolean }).pro, pro);
    const put = await worker.fetch(new Request("https://api/api/reminders", { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ subs: ["a", "b", "c", "d", "e", "f"].map((sid) => ({ id: sid, name: "Netflix " + sid, price: 4990, currency: "HUF", cycle: "monthly", nextCharge: "2026-12-12" })) }) }), env, ctx);
    assert.equal(put.status, 200);
    const out = await put.json() as { count: number; emailed: boolean };
    assert.equal(out.count, pro ? 6 : 5);
    assert.equal(out.emailed, true);
  }
  await settle();
});

test("Recommended tab: only EDUW members get suggestions", async () => {
  for (const [id, member] of [["PRO2", false], ["MEM1", true]] as const) {
    const { env } = makeEnv(acct(id, `${id}@example.com`));
    const login = await worker.fetch(post(good), env, ctx);
    const { token, member: loginMember } = await login.json() as { token: string; member: boolean };
    assert.equal(loginMember, member);
    const res = await worker.fetch(new Request("https://api/api/recommend?q=zene&max=4000&currency=HUF", { headers: { Authorization: `Bearer ${token}` } }), env, ctx);
    assert.equal(res.status, member ? 200 : 403);
    const data = await res.json() as { error?: string; results?: { name: string; currency: string; best: boolean }[] };
    if (member) {
      assert.ok(data.results && data.results.length > 0);
      assert.equal(data.results![0].currency, "HUF");
      assert.equal(data.results![0].best, true);
    } else assert.equal(data.error, "member_required");
  }
  const anon = await worker.fetch(new Request("https://api/api/recommend?q=zene"), makeEnv({}).env, ctx);
  assert.equal(anon.status, 401);
  await settle();
});
