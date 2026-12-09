export const REGISTER_SUBJECT = "Welcome to SubStop – thank you for choosing us!";
export const LOGIN_SUBJECT = "New device signed in to your SubStop account";

const REGISTER_BODY = `Hi,

Thank you for choosing SubStop! Your account is ready to use.

We hope you will enjoy keeping track of your subscriptions with us, and that SubStop helps you stop paying for the ones you no longer need.

If you have any questions or ideas, simply reply to this email. We are always happy to help.

Warm regards,
SubStop Customer Service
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
  return `Hi,

A device has just signed in to your SubStop account.
${line}

If this was you, there is nothing you need to do. Welcome back!

If you don't recognise this sign-in, please change your password right away and reply to this email, so we can help keep your account safe.

Warm regards,
SubStop Customer Service
`;
}

export type MailerBinding = {
  send(message: { site: string; to: string; subject: string; text: string }): Promise<{ from: string }>;
};

// Emails go out from your AgentMail account through the payhub worker
// ("SubStop Customer Service" inbox). SubStop itself holds no email key.
export async function sendInboxEmail(
  mailer: MailerBinding | undefined,
  message: { to: string; subject: string; text: string; kind: "registration" | "login" },
): Promise<void> {
  if (!mailer) {
    console.log(JSON.stringify({ message: "MAILER binding missing, skipping email", kind: message.kind }));
    return;
  }
  try {
    const { from } = await mailer.send({ site: "substop", to: message.to, subject: message.subject, text: message.text });
    console.log(JSON.stringify({ message: "email sent", kind: message.kind, from }));
  } catch (error) {
    console.error(JSON.stringify({
      message: "email send failed",
      kind: message.kind,
      error: error instanceof Error ? error.message : String(error),
    }));
  }
}
