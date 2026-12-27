import { expect, test, type Page } from '@playwright/test';
import { INSIDE, Office, listen } from './office.ts';

const MENU = {
  Counsellor: ['Today', 'Pipeline'],
  'Team lead': ['Team', 'Enquiries', 'Pipeline', 'People', 'Programmes'],
  Manager: ['Business', 'People', 'Access', 'Programmes', 'Security'],
  'IT approver': ['Access', 'Security'],
};
const HOME = { Counsellor: /Good (morning|afternoon|evening), Priya/, 'Team lead': /students need you/, Manager: /./, 'IT approver': /No browser is waiting/ };

test('a reviewer starts in a role, switches to every other one, and each sees only its own pages @live', async ({ browser }) => {
  const { office, page: arjun } = await Office.openAs(browser, /^Manager/);
  const strip = (page: Page) => page.getByRole('navigation', { name: 'Try another role' });
  const menu = (page: Page) => page.getByRole('navigation', { name: 'Main' });
  const switchTo = async (from: Page, role: string): Promise<Page> => {
    const [tab] = await Promise.all([office.context.waitForEvent('page'), strip(from).getByRole('button', { name: role }).click()]);
    listen(tab, role, office);
    await tab.waitForURL(INSIDE);
    return tab;
  };
  const pages: Array<[keyof typeof MENU, Page]> = [['Manager', arjun]];
  for (const role of ['Team lead', 'IT approver', 'Counsellor'] as const) pages.push([role, await switchTo(pages.at(-1)![1], role)]);

  for (const [role, page] of pages) {
    await test.step(`${role}: ${MENU[role].join(', ')}`, async () => {
      await expect(strip(page).locator('[aria-current]')).toHaveText(role);
      await expect(page.getByRole('heading', { level: 1, name: HOME[role] }).first()).toBeVisible();
      for (const label of MENU[role]) await expect(menu(page).getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible();
      await expect(menu(page).getByRole('link', { name: /^(Today|Team|Enquiries|Pipeline|Business|People|Access|Programmes|Security)/ })).toHaveCount(MENU[role].length);
    });
  }

  const [rahul, priya] = [pages[2]![1], pages[3]![1]];
  await test.step('typing the address of another role’s page opens nothing', async () => {
    for (const [page, path] of [[rahul, 'students'], [priya, 'people'], [arjun, 'enquiries']] as const) {
      await page.goto(page.url().replace(/(\/w\/[^/]+\/[^/]+)\/.*/, `$1/${path}`));
      await expect(page.getByRole('heading', { name: 'This page belongs to another role' })).toBeVisible();
    }
  });

  await test.step('switching back finds the tab that is open already', async () => {
    const tabs = office.context.pages().length;
    await strip(priya).getByRole('button', { name: 'Team lead' }).click();
    await priya.waitForTimeout(800);
    expect(office.context.pages().length).toBe(tabs);
  });

  await test.step('the manager stops a counsellor and gives access back, and one click signs that tab in again', async () => {
    const tabs = office.context.pages().length;
    await arjun.goto(arjun.url().replace(/enquiries$/, 'people'));
    await arjun.getByRole('button', { name: 'Stop access for Priya Nair' }).click();
    await arjun.getByRole('dialog').getByRole('textbox').fill('Laptop reported lost');
    await arjun.getByRole('dialog').getByRole('button', { name: 'Stop access' }).click();
    await expect(priya.getByRole('heading', { name: 'You can no longer sign in here' })).toBeVisible();
    await expect(priya.getByRole('button', { name: 'Go to the manager' })).toBeVisible();
    await strip(arjun).getByRole('button', { name: 'Counsellor' }).click();
    await expect(priya.getByText('This account is closed at the moment')).toBeVisible();
    // The right password still opens nothing.
    await priya.getByText('Sign in by typing, or as someone else').click();
    await priya.getByLabel('Login').fill('priya');
    await priya.getByLabel('Password').fill(await priya.locator('details b').innerText());
    await priya.getByRole('button', { name: 'Continue' }).click();
    await expect(priya.getByText('Your access was stopped. Please talk to your manager or team lead.')).toBeVisible();
    await arjun.getByRole('button', { name: 'Give access back to Priya Nair' }).click();
    await expect(arjun.getByRole('button', { name: 'Stop access for Priya Nair' })).toBeVisible();
    await strip(arjun).getByRole('button', { name: 'Counsellor' }).click();
    await expect(priya.getByRole('heading', { level: 1, name: HOME.Counsellor })).toBeVisible();
    expect(office.context.pages().length).toBe(tabs);
  });
  // Priya's open screen, and her attempt to come back.
  office.quiet(/^Counsellor: 40[13] \/api\/(staff|open)\//);
});

test('new enquiries say who got them and why, and the pipeline shows the same students by stage', async ({ browser }) => {
  const office = await Office.open(browser);
  const neha = await office.signIn('Neha Kapoor');
  await neha.getByRole('link', { name: 'Enquiries' }).click();
  const before = Number(/^\d+/.exec(await neha.getByRole('heading', { name: /new enquiries in seven days/ }).innerText())![0]);

  const phone = await office.phone();
  await phone.goto(`${office.studentOrigin}/e/${office.id}`);
  await phone.getByRole('button', { name: 'Fill it in for me' }).click();
  await phone.getByLabel('Full name').fill('Devika Rane');
  await phone.getByRole('radio', { name: 'हिंदी' }).check({ force: true });
  await phone.getByRole('checkbox').first().check();
  await phone.getByRole('button', { name: 'Ask for help' }).click();
  await phone.waitForURL(/\/c\//);

  const line = neha.getByRole('row', { name: /Devika Rane/ });
  await expect(neha.getByRole('heading', { name: `${before + 1} new enquiries in seven days` })).toBeVisible();
  await expect(line).toContainText(/Hindi · \d+ of \d+ places in use/);
  await expect(line).toContainText(/Priya Nair has \d:\d\d to accept/);

  const priya = await office.signIn('Priya Nair');
  await priya.getByRole('region', { name: 'New for you' }).getByRole('button', { name: /Devika Rane/ }).click();
  await priya.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(line).toContainText(/Priya Nair/);

  await priya.getByRole('link', { name: 'Pipeline' }).click();
  await expect(priya.getByRole('listitem', { name: /^New, / }).getByRole('button', { name: /Devika Rane/ })).toBeVisible();
  // Nobody drags a card: writing to her is what moves it.
  await priya.getByRole('button', { name: /Devika Rane/ }).click();
  await priya.getByPlaceholder(/Write to Devika/).fill('Namaste Devika, main Priya.');
  await priya.getByPlaceholder(/Write to Devika/).press('Enter');
  await phone.getByRole('textbox').fill('Namaste, haan boliye.');
  await phone.getByRole('button', { name: /^(Send|भेजें)$/ }).click();
  await neha.getByRole('link', { name: 'Pipeline' }).click();
  await expect(neha.getByRole('listitem', { name: /^Contacted, / }).getByRole('button', { name: /Devika Rane/ })).toBeVisible();
  // A name is looked for in every stage.
  await neha.getByRole('searchbox', { name: 'Search by name' }).fill('devika');
  await expect(neha.getByRole('row', { name: /Devika Rane/ })).toContainText('Contacted');
  office.quiet();
});
