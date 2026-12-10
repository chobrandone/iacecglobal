import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';
import { clientIp } from '../src/lib/client-fingerprint';
import { checkFormToken, checkTurnstile, isRepeatedMessage, issueFormToken, looksLikeSpam, mayAutoReply, mayNotifyStaff } from '../src/lib/form-guard';
import { EMAIL_RE, validateSubmission, type FormField } from '../src/lib/forms';
import { hit, isBlocked } from '../src/lib/rate-limit';
import { cleanHtml } from '../src/lib/sanitize';
import { allFields, withOverrides, withoutUploads } from '../src/lib/sponsorship/fields';

/** Abuse protection: rate limits, form tokens and the limits on who a form can email. */

const prisma = new PrismaClient();

test.describe.configure({ mode: 'serial' });
test.beforeEach(() => prisma.rateLimit.deleteMany());
test.afterAll(async () => {
  await prisma.rateLimit.deleteMany();
  await prisma.$disconnect();
});

test('a limit holds under simultaneous requests', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, () => hit('test:parallel', 5, 60_000)));
  expect(results.filter(Boolean)).toHaveLength(5);
  expect(await isBlocked('test:parallel', 5)).toBe(true);
});

test('a limit resets when its window ends', async () => {
  await hit('test:window', 1, 1);
  await new Promise((r) => setTimeout(r, 20));
  expect(await hit('test:window', 1, 60_000)).toBe(true);
});

test('a faked IP header cannot change who you appear to be', () => {
  const seen = (forwarded: string) => clientIp(new Headers({ 'x-forwarded-for': forwarded }));
  expect(seen('1.1.1.1, 198.51.100.7')).toBe('198.51.100.7');
  expect(seen('8.8.8.8, 2.2.2.2, 198.51.100.7')).toBe('198.51.100.7');
  expect(clientIp(new Headers())).toBe('unknown');
});

test('form tokens must be genuine, old enough, unexpired and unused', async () => {
  const now = Date.now();
  expect(await checkFormToken(undefined)).toBe(false);
  expect(await checkFormToken('junk')).toBe(false);

  const quick = issueFormToken(now);
  expect(await checkFormToken(quick, now + 1000)).toBe(false);

  const expired = issueFormToken(now - 2 * 86_400_000);
  expect(await checkFormToken(expired, now)).toBe(false);

  const good = issueFormToken(now);
  const [issued, nonce, signature] = good.split('.');
  expect(await checkFormToken(`${now - 60_000}.${nonce}.${signature}`, now)).toBe(false);
  expect(issued).toBe(String(now));

  expect(await checkFormToken(good, now + 4000)).toBe(true);
  expect(await checkFormToken(good, now + 5000)).toBe(false);
});

test('one address gets at most two auto-replies a day, however it is written', async () => {
  expect(await mayAutoReply('victim@example.test')).toBe(true);
  expect(await mayAutoReply('VICTIM@example.test ')).toBe(true);
  expect(await mayAutoReply('victim@example.test')).toBe(false);
  expect(await mayAutoReply('someone-else@example.test')).toBe(true);
});

test('the whole site stops auto-replying at the daily cap', async () => {
  const sent = [];
  for (let i = 0; i < 55; i += 1) sent.push(await mayAutoReply(`person${i}@example.test`));
  expect(sent.filter(Boolean)).toHaveLength(50);
});

test('the team is not flooded with notifications', async () => {
  const sent = [];
  for (let i = 0; i < 105; i += 1) sent.push(await mayNotifyStaff());
  expect(sent.filter(Boolean)).toHaveLength(100);
});

test('link spam is recognised, ordinary messages are not', () => {
  expect(looksLikeSpam({ message: 'buy http://a.example https://b.example www.c.example now' })).toBe(true);
  expect(looksLikeSpam({ message: 'Our church website is https://church.example. Please call us.' })).toBe(false);
});

test('advertising, markup and foreign-script spam is recognised', () => {
  for (const message of [
    'We offer SEO services to rank on Google',
    'Best online casino bonus',
    'Earn with crypto investment today',
    '<a href="x">cheap</a>',
    '[url=x]cheap[/url]',
    'Click bit.ly/abc123',
    'Купить дешево сейчас',
  ])
    expect(looksLikeSpam({ message }), message).toBe(true);
  expect(looksLikeSpam({ full_name: 'Win www.prize.example', message: 'Hello' })).toBe(true);
});

test('real messages to IACEC are not flagged', () => {
  for (const message of [
    'Good morning, our school in Bonabéri would like a two-day workshop for 30 teachers.',
    'Bonjour, je souhaite parrainer un enfant. Comment puis-je vous aider chaque mois ?',
    'I can help with web design as a volunteer. My work: https://www.grace.example/portfolio',
    'Our children play sport on Saturdays and we need support for transport.',
    'I would like to register my interest in: Christian Parents and Teachers Forum.',
  ])
    expect(looksLikeSpam({ full_name: 'Ngono Élise', email: 'elise@example.com', message }), message).toBe(false);
});

test('a long message pasted again and again is caught, a pre-filled registration is not', async () => {
  const pasted = { message: 'We have a wonderful opportunity for your organisation that will change everything for you and your members. '.repeat(3) };
  const seen = [];
  for (let i = 0; i < 5; i += 1) seen.push(await isRepeatedMessage(pasted));
  expect(seen).toEqual([false, false, false, true, true]);
  for (let i = 0; i < 6; i += 1) expect(await isRepeatedMessage({ message: 'I would like to register my interest in: Christian Parents and Teachers Forum.' })).toBe(false);
});

test('an email field accepts one address only', () => {
  for (const good of ['a.b+c@school.cm', 'marie-claire@mail.example.org']) expect(EMAIL_RE.test(good), good).toBe(true);
  for (const bad of ['a@b.cm,c@d.cm', 'a,b@c.cm', 'x<a@b.cm>', 'a@b.cm\nBcc: c@d.cm', 'a@b', '"a"@b.cm']) expect(EMAIL_RE.test(bad), bad).toBe(false);
});

test('the server refuses blank, oversized and malformed answers', () => {
  const fields: FormField[] = [
    { name: 'full_name', label: 'Name', type: 'text', required: true },
    { name: 'message', label: 'Message', type: 'textarea' },
    { name: 'consent', label: 'Consent', type: 'checkbox', required: true },
  ];
  expect(validateSubmission(fields, { full_name: '   ', consent: true })).toHaveProperty('full_name');
  expect(validateSubmission(fields, { full_name: { a: 1 }, consent: true })).toHaveProperty('full_name');
  expect(validateSubmission(fields, { full_name: 'A', consent: 'false' })).toHaveProperty('consent');
  expect(validateSubmission(fields, { full_name: 'A', consent: true, message: 'x'.repeat(5001) })).toHaveProperty('message');
  expect(validateSubmission(fields, { full_name: 'A', consent: true, message: 'Hello' })).toEqual({});
});

test('the registration form can be completed when document storage is not set up', () => {
  const list = withoutUploads(withOverrides());
  expect(allFields(list).some((f) => f.type === 'file' || f.type === 'signature')).toBe(false);
  expect(list.map((s) => s.id)).toEqual(withOverrides().map((s) => s.id));
  expect(list.find((s) => s.id === 'documents')?.intro).toContain('birth certificate');
});

test('Turnstile is skipped without keys, and refuses a missing answer with them', async () => {
  const saved = process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;
  expect(await checkTurnstile(undefined, '1.1.1.1')).toBe(true);
  process.env.TURNSTILE_SECRET_KEY = 'test-secret';
  expect(await checkTurnstile(undefined, '1.1.1.1')).toBe(false);
  if (saved) process.env.TURNSTILE_SECRET_KEY = saved;
  else delete process.env.TURNSTILE_SECRET_KEY;
});

test('rich text cannot carry scripts', () => {
  const dirty = '<p onclick="steal()">Hi</p><script>steal()</script><img src="x" onerror="steal()"><a href="javascript:steal()">x</a><iframe src="https://evil.example"></iframe>';
  const clean = cleanHtml(dirty);
  expect(clean).not.toMatch(/script|onerror|onclick|javascript:|iframe|steal/i);
  expect(clean).toContain('Hi');
});

test('security headers are sent', async ({ request }) => {
  const headers = (await request.get('/robots.txt')).headers();
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'self'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-powered-by']).toBeUndefined();
});
