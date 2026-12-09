import assert from "node:assert/strict";
import test from "node:test";
import { LOGIN_SUBJECT, REGISTER_SUBJECT, deviceSummary, loginBody, registerBody, sendInboxEmail } from "./email.ts";

const CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

test("registration email text is exact", () => {
  assert.equal(REGISTER_SUBJECT, "Welcome to SubStop – thank you for choosing us!");
  assert.equal(registerBody(), `Hi,

Thank you for choosing SubStop! Your account is ready to use.

We hope you will enjoy keeping track of your subscriptions with us, and that SubStop helps you stop paying for the ones you no longer need.

If you have any questions or ideas, simply reply to this email. We are always happy to help.

Warm regards,
SubStop Customer Service
`);
});

test("new sign-in email is polite and adds time plus device", () => {
  assert.equal(LOGIN_SUBJECT, "New device signed in to your SubStop account");
  const text = loginBody(new Date(Date.UTC(2026, 10, 7, 9, 36)), CHROME_WINDOWS);
  const lines = text.split("\n");
  assert.deepEqual(lines.slice(0, 3), ["Hi,", "", "A device has just signed in to your SubStop account."]);
  assert.match(lines[3], /Europe\/Budapest/);
  assert.match(lines[3], /10:36/);
  assert.match(lines[3], /Device: Chrome, Windows\.$/);
  assert.deepEqual(lines.slice(4), [
    "",
    "If this was you, there is nothing you need to do. Welcome back!",
    "",
    "If you don't recognise this sign-in, please change your password right away and reply to this email, so we can help keep your account safe.",
    "",
    "Warm regards,",
    "SubStop Customer Service",
    "",
  ]);
});

test("emails go out through the payhub Mailer as site substop", async () => {
  const sent: unknown[] = [];
  await sendInboxEmail({ send: async (m) => { sent.push(m); return { from: "x" }; } }, { to: "a@b.co", subject: "S", text: "T", kind: "login" });
  assert.deepEqual(sent, [{ site: "substop", to: "a@b.co", subject: "S", text: "T" }]);
  await sendInboxEmail({ send: async () => { throw new Error("down"); } }, { to: "a@b.co", subject: "S", text: "T", kind: "login" });
});

test("device summary reads a short browser and OS", () => {
  assert.equal(deviceSummary(CHROME_WINDOWS), "Device: Chrome, Windows.");
  assert.equal(
    deviceSummary("Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0"),
    "Device: Firefox, macOS.",
  );
  assert.equal(
    deviceSummary("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"),
    "Device: Safari, iOS.",
  );
  assert.equal(deviceSummary("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36"), "Device: Chrome, Android.");
  assert.equal(deviceSummary(""), "Device: unknown browser, unknown system.");
});
