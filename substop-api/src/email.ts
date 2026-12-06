export const AGENTMAIL_INBOX = "substop.customerservice@agentmail.to";

export const REGISTER_SUBJECT = "Thanks for choosing SubStop!";
export const LOGIN_SUBJECT = "New sign-in to your SubStop account";

const REGISTER_BODY = `Hi!

Thanks for signing up and choosing SubStop! If you have any questions, just reply to this email.

Cheers,
the SubStop team
`;

export function registerBody(): string {
  return REGISTER_BODY;
}

export function budapestStamp(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Budapest",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  const formatted = `${part("year")}. ${part("month")} ${part("day")}. ${part("hour")}:${part("minute")}`;
  return `Time: ${formatted} (Europe/Budapest).`;
}

export function deviceSummary(userAgent: string | null): string {
  const ua = (userAgent || "").slice(0, 400);
  if (!ua.trim()) return "Device: unknown browser, unknown system.";
  return `Device: ${browserName(ua)}, ${osName(ua)}.`;
}

function browserName(ua: string): string {
  if (/Edg\//.test(ua)) return "Edge";
  if (/OPR\/|Opera/.test(ua)) return "Opera";
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/Chrome\//.test(ua)) return "Chrome";
  if (/Safari\//.test(ua)) return "Safari";
  return "unknown browser";
}

function osName(ua: string): string {
  if (/Android/.test(ua)) return "Android";
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Windows NT/.test(ua)) return "Windows";
  if (/Mac OS X/.test(ua)) return "macOS";
  if (/CrOS/.test(ua)) return "ChromeOS";
  if (/Linux/.test(ua)) return "Linux";
  return "unknown system";
}

export function loginBody(now: Date, userAgent: string | null): string {
  const line = `${budapestStamp(now)} ${deviceSummary(userAgent)}`;
  return `Hi!

We noticed a new sign-in to your account. Welcome on your new device!
${line}

If this wasn't you, please change your password right away and contact us.

Cheers,
the SubStop team
`;
}

export async function sendInboxEmail(
  apiKey: string | undefined,
  message: { to: string; subject: string; text: string; kind: "registration" | "login" },
): Promise<void> {
  if (!apiKey) {
    console.log(JSON.stringify({
      message: "AGENTMAIL_API_KEY unset, skipping email",
      kind: message.kind,
      subject: message.subject,
    }));
    return;
  }
  const url = `https://api.agentmail.to/v0/inboxes/${encodeURIComponent(AGENTMAIL_INBOX)}/messages/send`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      to: [message.to],
      subject: message.subject,
      text: message.text,
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    console.error(JSON.stringify({
      message: "agentmail send failed",
      kind: message.kind,
      status: response.status,
      detail,
    }));
  }
}
