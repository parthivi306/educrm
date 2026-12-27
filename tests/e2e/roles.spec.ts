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
    // Rahul's page is open already, because he approved this browser.
    if (role === 'IT approver') return strip(from).getByRole('button', { name: role }).click().then(() => office.it);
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
  await test.step('typing the address of another role’s page opens nothing, and the manager is told', async () => {
    for (const [page, path, whose] of [[rahul, 'students', 'counsellor and the team lead'], [priya, 'people', 'team lead and the manager'], [arjun, 'enquiries', 'team lead']] as const) {
      await page.goto(page.url().replace(/(\/w\/[^/]+\/[^/]+)\/.*/, `$1/${path}`));
      await expect(page.getByRole('heading', { name: `This page is for the ${whose}` })).toBeVisible();
      await expect(page.getByText('403, refused')).toBeVisible();
    }
    await priya.getByRole('button', { name: 'Back to my work' }).click();
    await expect(priya.getByRole('heading', { level: 1, name: HOME.Counsellor })).toBeVisible();
    await menu(arjun).getByRole('link', { name: /^Security/ }).click();
    const alert = (who: string) => arjun.getByRole('listitem').filter({ hasText: 'Attempt to use a page of another role' }).filter({ hasText: `Account: ${who}` });
    for (const who of ['Priya Nair', 'Rahul Verma', 'Arjun Rao']) await expect(alert(who)).toBeVisible();
    await expect(arjun.getByRole('listitem').filter({ hasText: 'A computer that is not registered tried to open the CRM' })).toContainText('Handled by Rahul: Registered as GGN-014');
    await alert('Priya Nair').getByRole('button', { name: 'See Priya in the log' }).click();
    await expect(arjun.getByRole('row').filter({ hasText: 'the role does not allow it' }).first()).toContainText('Refused');
  });

  await test.step('switching back finds the tab that is open already', async () => {
    const tabs = office.context.pages().length;
    await strip(priya).getByRole('button', { name: 'Team lead' }).click();
    await priya.waitForTimeout(800);
    expect(office.context.pages().length).toBe(tabs);
  });

  await test.step('the manager stops a counsellor and gives access back, and one click signs that tab in again', async () => {
    const tabs = office.context.pages().length;
    await menu(arjun).getByRole('link', { name: /^People/ }).click();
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
  // Priya's open screen, her attempt to come back, and the pages that belong to other roles.
  office.quiet(/^Counsellor: 40[13] \/api\/(staff|open)\//, /^staff: 403 \/api\/staff\/team$/, /^Rahul Verma: 403 \/api\/staff\/students$/);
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
