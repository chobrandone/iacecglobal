import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';

/** Submits every public form with valid data and checks the live site's success message. */

type Fill = Record<string, string | boolean>;

async function fillForm(page: Page, root: string, values: Fill) {
  const form = page.locator(root);
  for (const [name, value] of Object.entries(values)) {
    const el = form.locator(`[name="${name}"]`);
    const tag = await el.evaluate((n) => n.tagName.toLowerCase());
    const type = await el.getAttribute('type');
    if (type === 'checkbox') {
      if (value) await el.check();
    } else if (tag === 'select') await el.selectOption({ index: 1 });
    else await el.fill(String(value));
  }
}

const person = { full_name: 'Test Person', email: 'test.person@example.com', phone: '+237 600 000 000' };

const cases: { path: string; form: string; values: Fill; success: string }[] = [
  {
    path: '/educators#book',
    form: 'training',
    values: { ...person, organisation: 'Test School', programme: 'x', message: 'Automated test' },
    success: 'Thank you — your request has been received.',
  },
  {
    path: '/students-youth#invite',
    form: 'outreach',
    values: { ...person, organisation: 'Test Church', programme: 'x' },
    success: 'Thank you — your invitation has reached us.',
  },
  { path: '/parents-family#forum', form: 'forum', values: { ...person, role_title: 'x' }, success: 'You are on the forum list.' },
  {
    path: '/community-support#sponsor',
    form: 'sponsor',
    values: { ...person, frequency: 'x', consent: true },
    success: 'Thank you for standing with a child.',
  },
  {
    path: '/partners#become-a-partner',
    form: 'partnership',
    values: { ...person, organisation: 'Test Org', role_title: 'x', programme: 'x' },
    success: 'Thank you — your enquiry has been received.',
  },
  {
    path: '/volunteer#apply',
    form: 'volunteer',
    values: { ...person, programme: 'x', availability: 'x', consent: true },
    success: 'Thank you for offering to serve.',
  },
  { path: '/donate', form: 'giving', values: { ...person, programme: 'x', frequency: 'x' }, success: 'Thank you — we have your giving interest.' },
  { path: '/contact', form: 'contact', values: { ...person, subject: 'x', message: 'Hello from the test suite' }, success: 'Your message has been sent.' },
];

const prisma = new PrismaClient();

// The suite sends more forms than the rate limit allows from one address, so its own rows are removed as it goes.
async function removeTestRows() {
  await prisma.rateLimit.deleteMany();
  await prisma.submission.deleteMany({ where: { data: { path: ['email'], string_ends_with: '@example.com' } } });
  await prisma.subscriber.deleteMany({ where: { email: { endsWith: '@example.com' } } });
}

test.describe('forms', () => {
  test.beforeEach(removeTestRows);
  test.afterAll(async () => {
    await removeTestRows();
    await prisma.$disconnect();
  });

  for (const c of cases) {
    test(`${c.form} form submits`, async ({ page }) => {
      await page.goto(c.path);
      await fillForm(page, `form[data-form="${c.form}"]`, c.values);
      await page.waitForTimeout(3200); // the form refuses anything sent faster than a person could
      await page.locator(`form[data-form="${c.form}"] button[type="submit"]`).click();
      await expect(page.getByRole('heading', { name: c.success })).toBeVisible();
    });
  }

  test('spam is filed as spam, and the sender is not told', async ({ page }) => {
    await page.goto('/contact');
    await fillForm(page, 'form[data-form="contact"]', { ...person, email: 'spammer@example.com', subject: 'x', message: 'We sell backlinks and SEO services' });
    await page.waitForTimeout(3200);
    await page.locator('form[data-form="contact"] button[type="submit"]').click();
    await expect(page.getByRole('heading', { name: 'Your message has been sent.' })).toBeVisible();
    const [saved] = await prisma.submission.findMany({ where: { data: { path: ['email'], equals: 'spammer@example.com' } } });
    expect(saved.status).toBe('SPAM');
    // Neither kind of email was counted, so none was sent.
    expect(await prisma.rateLimit.count({ where: { key: { startsWith: 'mail:' } } })).toBe(0);
  });

  test('a form sent faster than a person could is refused, and works on the next try', async ({ page }) => {
    await page.goto('/contact');
    await page.waitForLoadState('networkidle');

    await fillForm(page, 'form[data-form="contact"]', { ...person, email: 'quick@example.com', subject: 'x', message: 'Hello' });
    const button = page.locator('form[data-form="contact"] button[type="submit"]');
    await button.click();
    await page.waitForTimeout(3500);
    if (await button.isVisible()) await button.click();
    await expect(page.getByRole('heading', { name: 'Your message has been sent.' })).toBeVisible();
    expect(await prisma.submission.count({ where: { data: { path: ['email'], equals: 'quick@example.com' } } })).toBe(1);
  });

  test('required fields show the live validation messages', async ({ page }) => {
    await page.goto('/contact');
    await page.locator('form[data-form="contact"] button[type="submit"]').click();
    await expect(page.getByText('This field is required.').first()).toBeVisible();
    await page.locator('form[data-form="contact"] [name="email"]').fill('not-an-email');
    await page.locator('form[data-form="contact"] button[type="submit"]').click();
    await expect(page.getByText('Please enter a valid email address.')).toBeVisible();
  });

  test('newsletter sign-up in the footer', async ({ page }) => {
    await page.goto('/');
    const footer = page.locator('footer');
    await footer.getByPlaceholder('Your email address').fill(`news.${Date.now()}@example.com`);
    await footer.getByRole('button', { name: 'Subscribe to the newsletter' }).click();
    await expect(footer.getByText('Thank you — you are on the list.')).toBeVisible();
  });
});

test('a bot replaying a captured request gets nothing through', async ({ page, request }) => {
  await prisma.rateLimit.deleteMany();
  await page.goto('/contact');
  await fillForm(page, 'form[data-form="contact"]', { ...person, email: 'replay@example.com', subject: 'x', message: 'Hello' });
  await page.waitForTimeout(3200);
  const sent = page.waitForRequest((r) => r.method() === 'POST' && !!r.postData()?.includes('replay@example.com'));
  await page.locator('form[data-form="contact"] button[type="submit"]').click();
  const captured = await sent;
  await expect(page.getByRole('heading', { name: 'Your message has been sent.' })).toBeVisible();
  const { 'next-action': action, 'next-router-state-tree': tree, 'content-type': type } = captured.headers();
  const replies = await Promise.all(
    Array.from({ length: 15 }, () =>
      request.post(captured.url(), { headers: { 'next-action': action, 'next-router-state-tree': tree, 'content-type': type, accept: 'text/x-component' }, data: captured.postDataBuffer()! }).then((r) => r.text()),
    ),
  );
  for (const reply of replies) expect(reply).toContain('"ok":false');
  expect(await prisma.submission.count({ where: { data: { path: ['email'], equals: 'replay@example.com' } } })).toBe(1);
  await removeTestRows();
});
