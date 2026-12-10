import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DAY, MINUTE, hashKey, hit } from './rate-limit';

/** Protection for public forms against bots, and against using them to email strangers. */

const MIN_AGE_MS = 3_000; // NewsletterForm waits this long too. People take longer than this to fill in a form
const MAX_AGE_MS = DAY;
const MAX_LINKS = 1;

export type FormGuard = { token?: string; turnstile?: string };

const sign = (payload: string) =>
  createHmac('sha256', process.env.AUTH_SECRET ?? '')
    .update(payload)
    .digest('base64url');

export function issueFormToken(now = Date.now()) {
  const payload = `${now}.${randomBytes(12).toString('base64url')}`;
  return `${payload}.${sign(payload)}`;
}

/** Valid only if signed by this site, old enough to have been filled in by a person, and never used before. */
export async function checkFormToken(token: string | undefined, now = Date.now()) {
  const [issued, nonce, signature] = (typeof token === 'string' ? token : '').split('.');
  if (!issued || !nonce || !signature) return false;
  const expected = Buffer.from(sign(`${issued}.${nonce}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  const age = now - Number(issued);
  if (!(age >= MIN_AGE_MS && age <= MAX_AGE_MS)) return false;
  return hit(`form-token:${nonce}`, 1, MAX_AGE_MS);
}

/** Cloudflare Turnstile, when its keys are set. Without them, this check is skipped. */
export async function checkTurnstile(response: string | undefined, ip: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!response) return false;
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret, response, remoteip: ip }),
  }).catch(() => null);
  const result = (await res?.json().catch(() => null)) as { success?: boolean } | null;
  return result?.success === true;
}

/** Limits from one connection, and in total so that a botnet cannot get round the per-connection limit. */
export async function withinSubmissionLimits(ipHash: string) {
  return (await hit(`form:ip:${ipHash}`, 6, 10 * MINUTE)) && (await hit(`form:ip-day:${ipHash}`, 20, DAY)) && (await hit('form:all-day', 300, DAY));
}

/**
 * Auto-replies go to whatever address was typed, so they are the way a form could be used to email
 * strangers. Each address gets at most two a day, and there is a daily total for the whole site.
 */
export async function mayAutoReply(address: string) {
  return (await hit(`mail:to:${hashKey(address.trim().toLowerCase())}`, 2, DAY)) && (await hit('mail:auto-reply-day', 50, DAY));
}

/** Stops a flood reaching the team's inbox. Submissions past this are still saved in the admin. */
export const mayNotifyStaff = () => hit('mail:staff-day', 100, DAY);

const LINK = /(?:https?:\/\/|www\.)\S+/gi;
const MARKUP = /<\s*(?:a|script|iframe|img)\b|\[(?:url|link)\b|\bhref\s*=/i;
const SHORTENED = /\b(?:bit\.ly|tinyurl\.com|t\.me|goo\.gl|cutt\.ly|is\.gd|rb\.gy|telegra\.ph)\/\S/i;
const ADVERTISING = new RegExp(
  [
    'casino', 'online betting', 'viagra', 'cialis', 'porn', 'backlinks?', 'guest post', 'link building', 'seo (?:services?|agency|experts?|packages?)',
    '(?:rank|ranking|first page|page one) (?:on|of|in) google', 'bitcoin', 'crypto ?(?:currency|investment|trading)', 'forex', 'binary options',
    'web ?site traffic', 'instagram followers', 'web (?:design|development) (?:services?|agency|company)', 'email list for sale',
  ].map((w) => `\\b${w}\\b`).join('|'),
  'i',
);
const OTHER_SCRIPTS = /[\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu;

/** Advertising and link spam. Flagged messages are kept in the Spam list, so a wrong guess loses nothing. */
export function looksLikeSpam(values: Record<string, unknown>) {
  const entries = Object.entries(values).filter((e): e is [string, string] => typeof e[1] === 'string');
  const text = entries.map(([, v]) => v).join('\n');
  if (MARKUP.test(text) || SHORTENED.test(text) || ADVERTISING.test(text)) return true;
  if ((text.match(LINK) ?? []).length > MAX_LINKS) return true;
  // Nobody's name or phone number is a web address.
  if (entries.some(([name, v]) => /name|phone/.test(name) && v.search(LINK) !== -1)) return true;
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters > 0 && (text.match(OTHER_SCRIPTS) ?? []).length / letters > 0.3;
}

/** The same long message sent again and again, even from different connections. Short ones are ignored: event registrations all start from one pre-filled sentence. */
export async function isRepeatedMessage(values: Record<string, unknown>) {
  const longest = Object.values(values).filter((v): v is string => typeof v === 'string').sort((a, b) => b.length - a.length)[0] ?? '';
  const text = longest.toLowerCase().replace(/[\s\d]+/g, '');
  return text.length >= 150 && !(await hit(`form:same:${hashKey(text)}`, 3, DAY));
}
