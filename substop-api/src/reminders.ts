// Email reminders for everyone signed in (free and Pro): one right away when a
// subscription is added, and one the day before each charge.
import { ApiError } from "./errors.ts";

export const MAX_REMINDERS = 300;
const CURRENCIES = ["HUF", "EUR", "USD", "GBP"];
const CYCLES = ["monthly", "yearly", "trial"];

export type Reminder = { sub_id: string; name: string; price: number; currency: string; cycle: string; next_charge: string };

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

export function parseReminders(body: unknown): Reminder[] {
  const list = body && typeof body === "object" ? (body as { subs?: unknown }).subs : null;
  if (!Array.isArray(list) || list.length > MAX_REMINDERS) throw new ApiError(400, "invalid_json");
  const out: Reminder[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") throw new ApiError(400, "invalid_json");
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === "string" ? r.id.slice(0, 80) : "";
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 80) : "";
    const price = typeof r.price === "number" && Number.isFinite(r.price) && r.price >= 0 && r.price <= 1e8 ? r.price : NaN;
    const currency = typeof r.currency === "string" ? r.currency : "";
    const cycle = typeof r.cycle === "string" ? r.cycle : "";
    if (!id || !name || Number.isNaN(price) || !CURRENCIES.includes(currency) || !CYCLES.includes(cycle) || !isDate(r.nextCharge) || seen.has(id)) {
      throw new ApiError(400, "invalid_json");
    }
    seen.add(id);
    out.push({ sub_id: id, name, price, currency, cycle, next_charge: r.nextCharge });
  }
  return out;
}

/** Saves the person's list; returns the subscriptions that weren't on it before. */
export async function saveReminders(env: Env, userId: string, subs: Reminder[]): Promise<Reminder[]> {
  const { results } = await env.DB.prepare("SELECT sub_id, next_charge, last_sent FROM reminders WHERE user_id = ?").bind(userId)
    .all<{ sub_id: string; next_charge: string; last_sent: string | null }>();
  const sent = new Map(results.map((r) => [r.sub_id + "|" + r.next_charge, r.last_sent]));
  const known = new Set(results.map((r) => r.sub_id));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM reminders WHERE user_id = ?").bind(userId),
    ...subs.map((s) => env.DB.prepare(
      "INSERT INTO reminders (user_id, sub_id, name, price, currency, cycle, next_charge, last_sent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(userId, s.sub_id, s.name, s.price, s.currency, s.cycle, s.next_charge, sent.get(s.sub_id + "|" + s.next_charge) ?? null)),
  ]);
  return subs.filter((s) => !known.has(s.sub_id));
}

const MAX_ADDED_EMAILS_PER_DAY = 10;
const CYCLE_WORD: Record<string, string> = { monthly: "every month", yearly: "every year", trial: "free trial ends" };

/** The email sent right away when subscriptions are added. */
export function addedEmail(items: Reminder[], now = new Date()): { subject: string; text: string } {
  const today = budapestDate(now);
  const lines = items.map((i) => {
    const next = upcoming(i.next_charge, i.cycle, today);
    const when = !next ? "no upcoming charge" : next === today ? `${next} (today)` : next === budapestDate(now, 1) ? `${next} (tomorrow)` : next;
    return `- ${i.name}: ${money(i.price, i.currency)}, ${CYCLE_WORD[i.cycle] ?? i.cycle}. Next charge: ${when}`;
  }).join("\n");
  return {
    subject: items.length === 1 ? `SubStop: ${items[0]!.name} added, reminders are on` : `SubStop: ${items.length} subscriptions added, reminders are on`,
    text: `Hi,\n\nYou added ${items.length === 1 ? "this subscription" : "these subscriptions"} to SubStop:\n\n${lines}\n\nWe will email you 1 day before each charge, so you have time to cancel if you don't need it any more.\nYour list: https://xxnoelw.github.io/substop/app.html\n\nEDUW Customer Service`,
  };
}

/** Sends the "added" email at once (at most 10 a day per person, so it can't be used to spam). */
export async function sendAddedEmail(env: Env, userId: string, eduwId: string, items: Reminder[], now = new Date()): Promise<boolean> {
  if (!items.length) return false;
  const day = budapestDate(now);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, attempts, window_start) VALUES (?1, 1, ?2)
     ON CONFLICT(bucket) DO UPDATE SET attempts = rate_limits.attempts + 1 RETURNING attempts`,
  ).bind(`added|${userId}|${day}`, now.getTime()).first<{ attempts: number }>();
  if (!row || row.attempts > MAX_ADDED_EMAILS_PER_DAY) return false;
  await env.ACCOUNTS.notify(eduwId, addedEmail(items, now));
  return true;
}

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = (m - 1) + months;
  const year = y + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The next charge on or after `from` (monthly and yearly repeat; a trial ends once). */
export function upcoming(nextCharge: string, cycle: string, from: string): string | null {
  let date = nextCharge;
  const step = cycle === "monthly" ? 1 : cycle === "yearly" ? 12 : 0;
  if (!step) return date >= from ? date : null;
  for (let n = 1; date < from && n < 1000; n++) date = addMonths(nextCharge, step * n);
  return date;
}

export function budapestDate(now: Date, plusDays = 0): string {
  const d = new Date(now.getTime() + plusDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function money(price: number, currency: string): string {
  const digits = currency === "HUF" ? 0 : 2;
  return `${price.toFixed(digits)} ${currency}`;
}

/** Runs once a day: emails everyone (free and Pro) whose subscription charges tomorrow. */
export async function sendDueReminders(env: Env, now = new Date()): Promise<number> {
  const tomorrow = budapestDate(now, 1);
  const { results } = await env.DB.prepare(
    `SELECT r.user_id, r.sub_id, r.name, r.price, r.currency, r.cycle, r.next_charge, r.last_sent, u.eduw_id
     FROM reminders r JOIN users u ON u.id = r.user_id WHERE u.eduw_id IS NOT NULL`,
  ).all<Reminder & { user_id: string; last_sent: string | null; eduw_id: string }>();
  const due = new Map<string, { eduwId: string; items: typeof results }>();
  for (const r of results) {
    if (upcoming(r.next_charge, r.cycle, tomorrow) !== tomorrow || r.last_sent === tomorrow) continue;
    const entry = due.get(r.user_id) ?? { eduwId: r.eduw_id, items: [] };
    entry.items.push(r);
    due.set(r.user_id, entry);
  }
  let sent = 0;
  for (const [userId, { eduwId, items }] of due) {
    try {
      const lines = items.map((i) => `- ${i.name}: ${money(i.price, i.currency)}${i.cycle === "trial" ? " (free trial ends)" : ""}`).join("\n");
      await env.ACCOUNTS.notify(eduwId, {
        subject: items.length === 1 ? `SubStop: ${items[0]!.name} charges you tomorrow` : `SubStop: ${items.length} charges tomorrow`,
        text: `Hi,\n\nTomorrow (${tomorrow}) you will be charged for:\n\n${lines}\n\nIf you don't want to keep paying, cancel it today.\nYour list: https://xxnoelw.github.io/substop/app.html\n\nEDUW Customer Service`,
      });
      await env.DB.batch(items.map((i) => env.DB.prepare("UPDATE reminders SET last_sent = ? WHERE user_id = ? AND sub_id = ?").bind(tomorrow, userId, i.sub_id)));
      sent++;
    } catch (error) {
      console.error(JSON.stringify({ message: "reminder failed", error: error instanceof Error ? error.message : String(error) }));
    }
  }
  console.log(JSON.stringify({ message: "reminders run", people: sent }));
  return sent;
}
