import { expect, test, type Page } from '@playwright/test';
import { FRESH, inChrome, listen, openStudent } from './office.ts';

/** The same app as in the other tests, set up the way a real office would be. Nothing here is prepared, and nothing may be simulated. */
test('an office starts from an empty database with one setup code', async ({ browser }) => {
  test.skip(!!process.env['BASE_URL'], 'This one starts an office of its own on this computer.');
  const heard = { noise: [] as string[], sent: [] as string[] };
  const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: FRESH.url });
  const { ready } = await (await desk.request.get('/api/setup')).json();
  test.skip(ready, 'Another browser has set this office up earlier in the same run.');
  const tab = async (who: string): Promise<Page> => {
    const page = await desk.newPage();
    listen(page, who, heard);
    return page;
  };
  const choosePassword = async (page: Page) => {
    await page.getByLabel('New password').fill('paper boats in the rain');
    await page.getByRole('button', { name: 'Save and continue' }).click();
  };
  const useCode = async (page: Page, code: string) => {
    await page.getByRole('button', { name: /One-time code/ }).click();
    await page.getByLabel('One-time code').fill(code);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  const digits = /^\d{3} \d{3}$/;
  let door = '';
  const asha = await tab('asha');

  await test.step('whoever holds the setup code becomes the IT approver', async () => {
    await asha.goto('/');
    await asha.getByLabel('Setup code').fill('not-the-code');
    await asha.getByLabel('Name of this office').fill('Gurugram');
    await asha.getByLabel('Your full name').fill('Asha Pillai');
    await expect(asha.getByLabel('Your login')).toHaveValue('asha');
    await asha.getByRole('button', { name: 'Set up this office' }).click();
    await expect(asha.getByText('That is not the setup code of this deployment.')).toBeVisible();
    await asha.getByLabel('Setup code').fill(FRESH.code);
    await asha.getByRole('button', { name: 'Set up this office' }).click();
    await expect(asha.getByRole('heading', { name: 'Gurugram is ready' })).toBeVisible();
    const once = await asha.getByText(digits).innerText();
    await asha.getByRole('button', { name: 'Choose my password' }).click();
    await choosePassword(asha);
    // The start code came in the address, and has to be gone from it.
    await expect.poll(() => asha.url()).not.toContain('#');
    door = asha.url();
    if (inChrome(browser)) {
      const cdp = await desk.newCDPSession(asha);
      await cdp.send('WebAuthn.enable');
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      await asha.getByRole('button', { name: /Create a passkey/ }).click();
    } else await useCode(asha, once);
    await expect(asha.getByText('You are the only IT approver')).toBeVisible();
  });

  await test.step('the start address is now the door, and shows nobody', async () => {
    const page = await tab('door');
    await page.goto('/');
    await page.waitForURL(door);
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Asha');
    await page.close();
  });

  /** IT hands over a start code and later a one-time code, both read from the screen. */
  const join = async (name: string, role: string): Promise<Page> => {
    await asha.getByRole('button', { name: 'Add a person' }).click();
    const form = asha.getByRole('dialog', { name: 'Add a person' });
    await form.getByLabel('Full name').fill(name);
    await form.getByRole('radio', { name: role }).check({ force: true });
    await form.getByRole('checkbox', { name: /this one/ }).check();
    if (role === 'Counsellor') await form.getByLabel('Team', { exact: true }).selectOption({ label: 'After graduation' });
    await form.getByRole('button', { name: 'Add and get a start code' }).click();
    const given = asha.getByRole('dialog', { name: `Start code for ${name}` });
    const start = await given.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/).innerText();
    await given.getByRole('button', { name: 'Done' }).click();

    const page = await tab(name);
    await page.goto(door);
    await page.getByRole('button', { name: /First time here/ }).click();
    await page.getByLabel('Login').fill(name.split(' ')[0]!.toLowerCase());
    await page.getByLabel('Start code').fill(start);
    await choosePassword(page);
    await page.getByRole('button', { name: /One-time code/ }).waitFor();
    await asha.getByRole('button', { name: `Access for ${name}` }).click();
    await asha.getByRole('menuitem', { name: 'Issue a one-time code' }).click();
    const issued = asha.getByRole('dialog', { name: `One-time code for ${name}` });
    const once = await issued.getByText(digits).innerText();
    await issued.getByRole('button', { name: 'Close' }).click();
    await useCode(page, once);
    await page.waitForURL(/\/w\/[^/]+\/[^/]+/);
    return page;
  };

  const kavya = await join('Kavya Menon', 'Counsellor');
  const meena = await join('Meena Raghavan', 'Manager');

  await test.step('the manager adds a programme, and sees every new account', async () => {
    await expect(meena.getByRole('heading', { name: 'No enquiries in this period' })).toBeVisible();
    await meena.getByRole('link', { name: 'Security' }).click();
    await expect(meena.getByText('A new account was opened')).toHaveCount(3);
    await meena.getByRole('link', { name: 'Programmes' }).click();
    await expect(meena.getByRole('heading', { name: 'No programmes yet' })).toBeVisible();
  });

  await test.step('the first real enquiry reaches the counsellor', async () => {
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    listen(phone, 'phone', heard);
    await phone.goto(`http://student.localhost:${new URL(FRESH.url).port}/e/${door.split('/').at(-1)}`);
    await expect(phone.getByRole('button', { name: 'Fill it in for me' })).toHaveCount(0);
    await phone.getByLabel('Full name').fill('Nitin Verma');
    await phone.getByLabel('Mobile number').fill('98765 01234');
    await phone.getByLabel(/Course/).selectOption('mba');
    await phone.getByRole('radio', { name: 'हिंदी' }).check({ force: true });
    await phone.getByRole('radio', { name: 'I am the student, 18 or older' }).check({ force: true });
    await phone.getByRole('checkbox').first().check();
    await phone.getByRole('button', { name: 'Ask for help' }).click();
    await phone.waitForURL(/\/c\//);
    await openStudent(kavya, 'Nitin Verma');
    await kavya.getByRole('button', { name: 'Accept', exact: true }).click();
    await kavya.getByPlaceholder(/Write to Nitin/).fill('Namaste Nitin, main Kavya.');
    await kavya.getByPlaceholder(/Write to Nitin/).press('Enter');
    await expect(phone.getByText('Namaste Nitin, main Kavya.')).toBeVisible();
  });

  await test.step('from now on IT can only prepare an account, and the manager opens it', async () => {
    await asha.getByRole('button', { name: 'Add a person' }).click();
    const form = asha.getByRole('dialog', { name: 'Add a person' });
    await form.getByLabel('Full name').fill('Omkar Joshi');
    await form.getByLabel('Team', { exact: true }).selectOption({ label: 'After graduation' });
    await form.getByRole('button', { name: 'Add and get a start code' }).click();
    const given = asha.getByRole('dialog', { name: 'Start code for Omkar Joshi' });
    await expect(given.getByText('Waiting for a yes')).toBeVisible();
    await meena.getByRole('link', { name: /^People/ }).click();
    await meena.getByRole('button', { name: 'Approve Omkar Joshi' }).click();
    await expect(meena.getByRole('heading', { name: 'Nobody is waiting for your yes' })).toBeVisible();
    await expect(given.getByText('Waiting for a yes')).toBeHidden();
    await given.getByRole('button', { name: 'Done' }).click();
  });

  await test.step('a channel without an account is off, and says so', async () => {
    await kavya.getByRole('radio', { name: 'WhatsApp' }).click();
    await expect(kavya.getByText(/No WhatsApp account is connected yet/)).toBeVisible();
    await expect(kavya.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    for (const page of [asha, kavya, meena]) await expect(page.locator('body')).not.toContainText(/simulat|made-up|test workspace|\bguide\b/i);
  });

  await test.step('on another network the screen closes, and nobody can approve it for themselves', async () => {
    await desk.setExtraHTTPHeaders({ 'cf-connecting-ip': '198.51.100.9' });
    // A refresh in the background may be refused first. Then the screen is closed before the click.
    await kavya.getByRole('link', { name: 'Pipeline' }).click({ timeout: 2_000 }).catch(() => undefined);
    await expect(kavya.getByRole('heading', { name: 'Not an office network' })).toBeVisible();
    await expect(kavya.locator('body')).not.toContainText('Nitin');
    await expect(kavya.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(kavya.getByRole('button', { name: /Approve/ })).toHaveCount(0);
    await desk.setExtraHTTPHeaders({});
    await kavya.getByRole('button', { name: 'Check again' }).click();
    await expect(kavya.getByRole('heading', { level: 1, name: /Pipeline|Nitin Verma/ })).toBeVisible();
  });
  // The wrong setup code, and the wrong network.
  expect(heard.noise.filter((line) => !/asha: 403 \/api\/setup|: 403 \/api\/staff\//.test(line))).toEqual([]);
});
