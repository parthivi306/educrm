import { expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';

/** A second copy of the app, running with the settings of a real office. playwright.config.ts starts it with an empty database. */
export const FRESH = { url: 'http://localhost:8791', code: 'only-for-tests-0123456789abcdef' };

export const inChrome = (browser: Browser) => browser.browserType().name() === 'chromium';
/** Chrome is asked for the camera and microphone here. Firefox has them allowed in playwright.config.ts. */
const media = (browser: Browser): BrowserContextOptions => (inChrome(browser) ? { permissions: ['microphone', 'camera'] } : {});

/** Everything a page complained about. Each test ends by saying which complaints it expected. */
export function listen(page: Page, who: string, { noise, sent }: { noise: string[]; sent: string[] }): void {
  page.on('request', (r) => { const { pathname } = new URL(r.url()); if (pathname.startsWith('/api/')) sent.push(`${r.method()} ${pathname}`); });
  page.on('pageerror', (e) => noise.push(`${who}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) noise.push(`${who}: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) noise.push(`${who}: ${r.status()} ${new URL(r.url()).pathname}`);
  });
}

/** The address of somebody who is signed in. */
export const INSIDE = /\/w\/[^/]+\/[^/?]+/;

/** IT reads the number off the refused screen and approves it under Access, with the number typed in. */
export async function approveAsIt(it: Page, number: string): Promise<void> {
  await it.getByRole('button', { name: 'Approve', exact: true }).first().click();
  const dialog = it.getByRole('dialog');
  await dialog.getByLabel('Number on their screen').fill(number);
  await dialog.getByRole('button', { name: 'Approve browser' }).click();
  await expect(dialog).toBeHidden();
}
export const numberOn = async (page: Page) => (await page.getByLabel(/^Number( \d){6}$/).innerText()).trim();

/** A test workspace where IT has approved the computer that everybody else sits at. People sign in to it, each in a tab of their own. */
export class Office {
  noise: string[] = [];
  /** Every call to the server, from staff and students together. */
  sent: string[] = [];
  private spare: Page | null;
  /** The tab in which Rahul from IT approved this computer. */
  it!: Page;
  private constructor(private browser: Browser, readonly context: BrowserContext, first: Page, readonly door: string, readonly studentOrigin: string) {
    this.spare = first;
  }
  get id(): string {
    return this.door.split('/').at(-1)!;
  }

  static async open(browser: Browser): Promise<Office> {
    const { office, page } = await Office.arrive(browser, 'Open a test workspace');
    await expect(page.getByRole('button', { name: /Priya Nair/ })).toBeVisible();
    return office;
  }

  /** The other way in: a role on the start page. The same checks follow, and then that person is signed in. */
  static async openAs(browser: Browser, card: RegExp): Promise<{ office: Office; page: Page }> {
    const { office, page } = await Office.arrive(browser, card);
    office.spare = null;
    await page.waitForURL(INSIDE);
    return { office, page };
  }

  private static async arrive(browser: Browser, button: string | RegExp): Promise<{ office: Office; page: Page }> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...media(browser) });
    const page = await context.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: button }).click();
    await page.waitForURL(/\/w\/[^/]+$/);
    const door = page.url().replace(/\?.*/, '');
    const { studentOrigin } = await (await page.request.get('/api/config')).json();
    const office = new Office(browser, context, page, door, studentOrigin);
    listen(page, 'staff', office);
    // Rahul's own computer was set up together with the workspace, so his card opens at once.
    if (String(button).includes('IT')) return { office, page: (office.it = page) };
    await expect(page.getByRole('heading', { name: 'This browser isn’t registered with the office' })).toBeVisible();
    const number = await numberOn(page);
    const [it] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: 'Open the IT approver’s page' }).click()]);
    listen(it, 'Rahul Verma', office);
    await approveAsIt(it, number);
    office.it = it;
    await page.bringToFront();
    return { office, page };
  }

  async signIn(name: string): Promise<Page> {
    // Rahul is at his own computer already.
    if (name === 'Rahul Verma') return this.it.reload().then(() => this.it);
    const page = this.spare ?? (await this.context.newPage());
    if (!this.spare) {
      listen(page, name, this);
      await page.goto(this.door);
    }
    this.spare = null;
    await signInWithCode(page, name);
    return page;
  }

  /** Somebody else in a tab of their own, the way the role switch opens it. */
  async enter(login: string): Promise<Page> {
    const page = await this.context.newPage();
    listen(page, login, this);
    await page.goto(`${this.door}?as=${login}`);
    await page.waitForURL(INSIDE);
    return page;
  }

  /** A separate phone: nothing is shared with the office browser. */
  async phone(locale = 'en-IN'): Promise<Page> {
    const context = await this.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale, ...media(this.browser), ...(inChrome(this.browser) ? { isMobile: true, hasTouch: true } : {}) });
    const page = await context.newPage();
    listen(page, 'phone', this);
    return page;
  }

  /** The private page of whoever is open on this screen, on a phone. */
  async privatePage(staff: Page, locale?: string, before?: (phone: Page) => Promise<unknown>): Promise<Page> {
    const phone = await this.phone(locale);
    await before?.(phone);
    await staff.evaluate(() => { window.open = () => null; });
    await staff.getByRole('button', { name: 'Guide', exact: true }).click();
    const [answer] = await Promise.all([staff.waitForResponse(/\/api\/demo\/student$/), staff.getByRole('button', { name: /^Open .+'s page$/ }).click()]);
    await phone.goto((await answer.json()).link);
    await phone.waitForURL(/\/c\//);
    await staff.getByRole('button', { name: 'Close the guide' }).click();
    return phone;
  }

  async moveClock(staff: Page, button: string): Promise<void> {
    await staff.getByRole('button', { name: 'Guide', exact: true }).click();
    await staff.getByText('Move the office clock').click();
    await Promise.all([staff.waitForResponse(/\/api\/demo\/clock$/), staff.getByRole('button', { name: button }).click()]);
    await staff.getByRole('button', { name: 'Close the guide' }).click();
  }

  quiet(...expected: RegExp[]): void {
    expect(this.noise.filter((line) => !expected.some((e) => e.test(line)))).toEqual([]);
  }
}

export async function signInWithCode(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await page.getByRole('button', { name: /One-time code/ }).click();
  await expect(page.getByLabel('One-time code')).toHaveValue(/^\d{3} ?\d{3}$/);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(INSIDE);
}

export async function openStudent(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeVisible();
}

/** Only lists inside the app may scroll, never the app as a whole. */
export const pageSlack = (page: Page) => page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]);
