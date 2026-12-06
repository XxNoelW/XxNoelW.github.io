import assert from "node:assert/strict";
import test from "node:test";
import { LOGIN_SUBJECT, REGISTER_SUBJECT, deviceSummary, loginBody, registerBody } from "./email.ts";

const CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

test("registration email text is exact", () => {
  assert.equal(REGISTER_SUBJECT, "Thanks for choosing SubStop!");
  assert.equal(registerBody(), `Hi!

Thanks for signing up and choosing SubStop! If you have any questions, just reply to this email.

Cheers,
the SubStop team
`);
});

test("login email keeps the approved text and adds time plus device after the welcome", () => {
  assert.equal(LOGIN_SUBJECT, "New sign-in to your SubStop account");
  const text = loginBody(new Date(Date.UTC(2026, 10, 7, 9, 36)), CHROME_WINDOWS);
  const lines = text.split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "Hi!",
    "",
    "We noticed a new sign-in to your account. Welcome on your new device!",
  ]);
  assert.match(lines[3], /Europe\/Budapest/);
  assert.match(lines[3], /10:36/);
  assert.match(lines[3], /Device: Chrome, Windows\.$/);
  assert.deepEqual(lines.slice(4), [
    "",
    "If this wasn't you, please change your password right away and contact us.",
    "",
    "Cheers,",
    "the SubStop team",
    "",
  ]);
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
