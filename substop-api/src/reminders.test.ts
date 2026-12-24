import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { sendDueReminders, upcoming, budapestDate, parseReminders, saveReminders, sendAddedEmail } from "./reminders.ts";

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

test("next charge rolls forward by month and year; trials end once", () => {
  assert.equal(upcoming("2026-01-31", "monthly", "2026-02-15"), "2026-02-28");
  assert.equal(upcoming("2026-01-31", "monthly", "2026-03-01"), "2026-03-31");
  assert.equal(upcoming("2025-05-10", "yearly", "2026-05-01"), "2026-05-10");
  assert.equal(upcoming("2026-05-10", "trial", "2026-05-11"), null);
  assert.equal(upcoming("2026-05-10", "trial", "2026-05-10"), "2026-05-10");
  assert.equal(budapestDate(new Date("2026-12-11T23:30:00Z")), "2026-12-12");
});

test("bad reminder lists are refused", () => {
  assert.throws(() => parseReminders({ subs: [{ id: "a", name: "X", price: 1, currency: "XYZ", cycle: "monthly", nextCharge: "2026-01-01" }] }));
  assert.throws(() => parseReminders({ subs: "no" }));
  assert.equal(parseReminders({ subs: [] }).length, 0);
});

test("free and Pro people both get one email for tomorrow's charges, once", async () => {
  const DB = makeDb();
  const mails: [string, { subject: string; text: string }][] = [];
  const ACCOUNTS = {
    plan: async (id: string) => ({ tier: null, unlocks: id === "P" ? ["substop"] : [], ultra: false }),
    notify: async (id: string, m: { subject: string; text: string }) => { mails.push([id, m]); return { sent: true }; },
  };
  const env = { DB, ACCOUNTS } as unknown as Env;
  for (const [uid, eduw] of [["u1", "P"], ["u2", "F"]]) {
    DB.raw.prepare("INSERT INTO users (id,email,email_normalized,password_hash,password_salt,created_at,eduw_id) VALUES (?,?,?,'','',0,?)").run(uid, uid + "@x.com", uid + "@x.com", eduw);
    DB.raw.prepare("INSERT INTO reminders (user_id,sub_id,name,price,currency,cycle,next_charge) VALUES (?, 'a', 'Netflix', 4990, 'HUF', 'monthly', '2026-11-12')").run(uid);
    DB.raw.prepare("INSERT INTO reminders (user_id,sub_id,name,price,currency,cycle,next_charge) VALUES (?, 'b', 'Gym', 20, 'EUR', 'monthly', '2026-12-20')").run(uid);
  }
  const now = new Date("2026-12-11T06:17:00Z");
  assert.equal(await sendDueReminders(env, now), 2);
  assert.equal(mails.length, 2);
  assert.deepEqual(mails.map((m) => m[0]).sort(), ["F", "P"]);
  assert.match(mails[0]![1].subject, /Netflix charges you tomorrow/);
  assert.match(mails[0]![1].text, /4990 HUF/);
  assert.doesNotMatch(mails[0]![1].text, /Gym/);
  assert.equal(await sendDueReminders(env, now), 0);
  assert.equal(mails.length, 2);
});

test("adding a subscription sends an email right away, only for new ones, max 10 a day", async () => {
  const DB = makeDb();
  const mails: [string, { subject: string; text: string }][] = [];
  const ACCOUNTS = { notify: async (id: string, m: { subject: string; text: string }) => { mails.push([id, m]); return { sent: true }; } };
  const env = { DB, ACCOUNTS } as unknown as Env;
  DB.raw.prepare("INSERT INTO users (id,email,email_normalized,password_hash,password_salt,created_at,eduw_id) VALUES ('u1','a@x.com','a@x.com','','',0,'F')").run();
  const now = new Date("2026-12-11T10:00:00Z");
  const sub = (id: string, name: string, next = "2026-12-12") => ({ sub_id: id, name, price: 9.99, currency: "EUR", cycle: "monthly", next_charge: next });
  let added = await saveReminders(env, "u1", [sub("a", "Netflix")]);
  assert.equal(added.length, 1);
  assert.equal(await sendAddedEmail(env, "u1", "F", added, now), true);
  assert.match(mails[0]![1].subject, /Netflix added/);
  assert.match(mails[0]![1].text, /9\.99 EUR, every month\. Next charge: 2026-12-12 \(tomorrow\)/);
  assert.match(mails[0]![1].text, /1 day before each charge/);
  added = await saveReminders(env, "u1", [sub("a", "Netflix"), sub("b", "Spotify", "2026-01-05")]);
  assert.deepEqual(added.map((a) => a.name), ["Spotify"]);
  assert.match(addedText(await (async () => { await sendAddedEmail(env, "u1", "F", added, now); return mails[1]![1].text; })()), /Spotify: .*Next charge: 2027-01-05/);
  assert.equal((await saveReminders(env, "u1", [sub("a", "Netflix"), sub("b", "Spotify")])).length, 0);
  for (let i = 0; i < 12; i++) await sendAddedEmail(env, "u1", "F", [sub("x" + i, "X")], now);
  assert.equal(mails.length, 10);
});

const addedText = (t: string) => t;
