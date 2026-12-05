import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import { BASE_URL } from './playwright.config';

/** The server rejects unsafe API calls without a same-origin Origin header (CSRF guard). */
export const ORIGIN = new URL(BASE_URL).origin;

export const PERSONAS = {
  avery: 'avery.chen@example.com', // org admin
  jordan: 'jordan.patel@example.com', // HR admin, Customer Support editor
  sam: 'sam.rivera@example.com', // Finance editor
  morgan: 'morgan.lee@example.com', // viewer everywhere
  riley: 'riley.brooks@example.com', // Engineering admin
} as const;
export type Persona = keyof typeof PERSONAS;

interface DevUser {
  id: string;
  email: string;
  name: string;
}

let usersCache: DevUser[] | null = null;
export async function devUsers(request: APIRequestContext): Promise<DevUser[]> {
  if (!usersCache) {
    const res = await request.get('/api/v1/auth/dev-users');
    expect(res.ok()).toBeTruthy();
    usersCache = ((await res.json()) as { items: DevUser[] }).items;
  }
  return usersCache;
}

/** Signs in through the dev-login API; the session cookie is shared with the page. */
export async function loginAs(page: Page, who: Persona): Promise<DevUser> {
  const users = await devUsers(page.request);
  const u = users.find((x) => x.email === PERSONAS[who]);
  if (!u) throw new Error(`No dev user ${who}`);
  const res = await page.request.post('/api/v1/auth/dev-login', { data: { userId: u.id }, headers: { origin: ORIGIN } });
  expect(res.ok()).toBeTruthy();
  return u;
}

export async function api<T>(page: Page, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, data?: unknown): Promise<{ status: number; body: T }> {
  const res = await page.request.fetch(`/api/v1${path}`, { method, data, headers: method === 'GET' ? {} : { origin: ORIGIN } });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : null) as T };
}

/**
 * Every test fails on console errors or failed requests (A12). Tests that
 * deliberately provoke a 403 register it with `allowStatus`.
 */
export const test = base.extend<{ allowStatus: (status: number, urlPart?: string) => void; _guard: void }>({
  allowStatus: [
    // eslint-disable-next-line no-empty-pattern -- Playwright fixtures must destructure their dependencies
    async ({}, use, testInfo) => {
      const allowed: { status: number; urlPart?: string }[] = [];
      (testInfo as unknown as { _allowed: typeof allowed })._allowed = allowed;
      await use((status, urlPart) => allowed.push({ status, urlPart }));
    },
    { scope: 'test' },
  ],
  _guard: [
    async ({ page, allowStatus }, use, testInfo) => {
      void allowStatus;
      const allowed = (testInfo as unknown as { _allowed: { status: number; urlPart?: string }[] })._allowed;
      const problems: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
      });
      page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
      page.on('response', (res) => {
        const status = res.status();
        if (status < 400) return;
        const url = res.url();
        if (allowed.some((a) => a.status === status && (!a.urlPart || url.includes(a.urlPart)))) return;
        problems.push(`${status} ${res.request().method()} ${url}`);
      });
      page.on('requestfailed', (req) => {
        const err = req.failure()?.errorText ?? '';
        // Navigations away from a page abort in-flight requests; that is not a failure.
        if (err.includes('ERR_ABORTED')) return;
        problems.push(`requestfailed: ${req.method()} ${req.url()} ${err}`);
      });
      await use();
      // Console 403 messages for allowed statuses are logged by the browser as errors.
      const filtered = problems.filter((p) => !(p.startsWith('console: Failed to load resource') && allowed.some((a) => p.includes(`status of ${a.status}`))));
      expect(filtered, 'console errors / failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Waits until no skeletons are visible. */
export async function settled(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 });
}

/** A toast with the given title. */
export function toast(page: Page, title: string | RegExp) {
  return page.locator('.toast__title', { hasText: title }).first();
}
