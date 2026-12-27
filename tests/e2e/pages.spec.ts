import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { Office, openStudent, pageSlack } from './office.ts';

const SIZES = { desk: { width: 1440, height: 900 }, 'small laptop': { width: 1093, height: 614 }, phone: { width: 390, height: 844 } };

async function broken(page: Page): Promise<string[]> {
  // Not for a dot that pulses as long as somebody waits: that one never ends.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime))).map((a) => a.finished.catch(() => undefined))));
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

/** No accessibility rule broken, and nothing sticks out of the window, at every size. */
async function inspect(page: Page, name: string, sizes: Array<keyof typeof SIZES> = ['desk', 'small laptop', 'phone']) {
  await test.step(name, async () => {
    for (const size of sizes) {
      await page.setViewportSize(SIZES[size]);
      let found = await broken(page);
      if (found.length) {
        // A panel that was still fading in is half transparent. It counts only if it is wrong when it stands still.
        await page.waitForTimeout(500);
        found = await broken(page);
      }
      expect.soft(found, `${name}, ${size}`).toEqual([]);
      const [wide] = await pageSlack(page);
      expect.soft(wide, `${name}, ${size}: sticks out sideways`).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize(SIZES.desk);
  });
}

test('every staff page is accessible and fits every screen', async ({ browser, page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open a test workspace' })).toBeVisible();
  await inspect(page, 'start page');

  const office = await Office.open(browser);
  const door = await office.context.newPage();
  await door.goto(office.door);
  await expect(door.getByRole('button', { name: /Priya Nair/ })).toBeVisible();
  await inspect(door, 'sign-in page');
  const stranger = await office.phone();
  await stranger.goto(office.door);
  await expect(stranger.getByRole('heading', { name: 'This browser isn’t registered with the office' })).toBeVisible();
  await inspect(stranger, 'access denied');

  const priya = await office.signIn('Priya Nair');
  await expect(priya.getByText('Planned for today')).toBeVisible();
  await inspect(priya, 'today');
  await openStudent(priya, 'Aarav Sharma');
  await inspect(priya, 'record');
  // Seven channels, all in view with their names: on a small laptop, on one at 125 %, and on a big screen.
  for (const [width, height] of [[1366, 768], [1093, 614], [1920, 1080]] as const) {
    await priya.setViewportSize({ width, height });
    const cut = await priya.getByRole('group', { name: 'Filter the timeline by channel' }).getByRole('button').evaluateAll((all) =>
      all.filter((b) => { const name = b.querySelector('span')!; const box = b.getBoundingClientRect(); return name.offsetWidth < 10 || name.scrollWidth > name.clientWidth || box.right > innerWidth || box.left < 0; }).map((b) => b.textContent));
    expect(cut, `${width} px`).toEqual([]);
  }
  await priya.setViewportSize(SIZES.desk);
  await priya.getByRole('button', { name: 'Compare and add' }).click();
  await inspect(priya, 'programmes dialog', ['desk', 'phone']);
  await priya.keyboard.press('Escape');
  await priya.getByRole('button', { name: 'Guide', exact: true }).click();
  await expect(priya.getByRole('heading', { name: 'Guide for reviewers' })).toBeVisible();
  await inspect(priya, 'guide', ['desk', 'phone']);
  await priya.getByRole('button', { name: 'Close the guide' }).click();
  await priya.getByRole('link', { name: 'Pipeline' }).click();
  await expect(priya.getByRole('listitem', { name: /^Counselled, / })).toBeVisible();
  await inspect(priya, 'pipeline');
  await priya.getByRole('button', { name: 'List', exact: true }).click();
  await expect(priya.getByRole('columnheader', { name: 'Last activity' })).toBeVisible();
  await inspect(priya, 'pipeline as a list');

  const neha = await office.signIn('Neha Kapoor');
  await expect(neha.getByRole('heading', { name: /students need you/ })).toBeVisible();
  await inspect(neha, 'team');
  await neha.getByRole('link', { name: 'Enquiries' }).click();
  await expect(neha.getByRole('heading', { name: /new enquiries in seven days/ })).toBeVisible();
  await inspect(neha, 'enquiries');
  await neha.getByRole('link', { name: 'Pipeline' }).click();
  await expect(neha.getByRole('listitem', { name: /^Contacted, / })).toBeVisible();
  await inspect(neha, "the team's pipeline", ['desk']);
  await neha.getByRole('link', { name: /^People/ }).click();
  await expect(neha.getByRole('button', { name: 'Approve Isha Bansal' })).toBeVisible();
  await inspect(neha, 'people of the team', ['desk', 'phone']);
  await neha.getByRole('link', { name: 'Programmes' }).click();
  await neha.getByRole('button', { name: 'Change Online MBA, Aravali Online University' }).click();
  await inspect(neha, 'programme dialog', ['desk', 'phone']);
  await neha.keyboard.press('Escape');
  await inspect(neha, 'programmes');
  const arjun = await office.signIn('Arjun Rao');
  await expect(arjun.getByText('How far students get')).toBeVisible();
  await inspect(arjun, 'business');
  for (const [tab, title] of [['Which sources work', 'Which sources bring students who enrol'], ['Room for more', 'Room for more students']] as const) {
    await arjun.getByRole('tab', { name: tab }).click();
    await expect(arjun.getByRole('heading', { name: title })).toBeVisible();
    await inspect(arjun, tab, ['desk', 'phone']);
  }
  await arjun.getByRole('link', { name: /^People/ }).click();
  await arjun.getByRole('tab', { name: 'What each role may do' }).click();
  await expect(arjun.getByRole('rowheader', { name: /Export/ })).toBeVisible();
  await inspect(arjun, 'what each role may do');
  await arjun.getByRole('tab', { name: 'Everybody with an account' }).click();
  await inspect(arjun, 'people');
  await arjun.getByRole('button', { name: 'Stop access for Kabir Mehta' }).click();
  await inspect(arjun, 'stop access', ['desk', 'phone']);
  await arjun.keyboard.press('Escape');
  await arjun.getByRole('link', { name: 'Access' }).click();
  await expect(arjun.getByText('Registered browsers')).toBeVisible();
  await inspect(arjun, 'access as the manager', ['desk', 'phone']);
  await arjun.getByRole('link', { name: 'Security' }).click();
  await expect(arjun.getByRole('tab', { name: 'Activity log' })).toBeVisible();
  await inspect(arjun, 'security');
  const rahul = await office.signIn('Rahul Verma');
  await expect(rahul.getByText('Registered browsers')).toBeVisible();
  await inspect(rahul, 'access');
  await rahul.getByRole('button', { name: 'Add a person' }).click();
  await rahul.getByLabel('Full name').fill('Zubin Daruwala');
  await inspect(rahul, 'add a person', ['desk', 'phone']);
  await rahul.getByLabel('Team', { exact: true }).selectOption({ index: 1 });
  await rahul.getByRole('button', { name: 'Add and get a start code' }).click();
  await expect(rahul.getByRole('button', { name: 'Approve it as the manager' })).toBeVisible();
  await inspect(rahul, 'start code', ['desk', 'phone']);
  await rahul.keyboard.press('Escape');
  await rahul.getByRole('button', { name: 'Connect a form' }).click();
  await rahul.getByRole('button', { name: 'Fill in an example' }).click();
  await inspect(rahul, 'connect a form', ['desk', 'phone']);
  await rahul.getByRole('button', { name: 'Connect and get a key' }).click();
  await expect(rahul.getByRole('button', { name: 'Send a test enquiry' })).toBeVisible();
  await inspect(rahul, 'form key', ['desk', 'phone']);
  await rahul.keyboard.press('Escape');
  await door.reload();
  await door.getByText('Sign in by typing, or as someone else').click();
  await door.getByRole('button', { name: /First time here/ }).click();
  await inspect(door, 'first sign-in', ['desk', 'phone']);
  office.quiet();
});

test('a part that is gone after an update is replaced alone, and the rest goes on', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  // A new version is online, and the files of the old one no longer exist.
  const gone = /\/assets\/(Students|Guide)-[^/]+\.js$/;
  await priya.route(gone, (route) => route.fulfill({ status: 404 }));
  const main = priya.getByRole('main');
  await priya.getByRole('link', { name: 'Pipeline' }).click();
  await expect(main.getByRole('heading', { name: 'This page did not load' })).toBeVisible();
  await inspect(priya, 'missing page', ['desk', 'phone']);
  await priya.getByRole('button', { name: 'Guide', exact: true }).click();
  await expect(priya.getByRole('complementary', { name: 'Guide for reviewers' }).getByRole('heading', { name: 'This page did not load' })).toBeVisible();
  await priya.getByRole('button', { name: 'Guide', exact: true }).click();
  await priya.getByRole('link', { name: 'Today' }).click();
  await expect(priya.getByText('Planned for today')).toBeVisible();
  await priya.getByRole('link', { name: 'Pipeline' }).click();
  await priya.unroute(gone);
  await main.getByRole('button', { name: 'Load it again' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Pipeline' })).toBeVisible();
  // The browser itself complains about the missing files.
  office.quiet(/^staff: /);
});

test('every student page is accessible in both languages', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  for (const locale of ['en-IN', 'hi-IN']) {
    const form = await office.phone(locale);
    await form.goto(`${office.studentOrigin}/e/${office.id}`);
    await expect(form.getByRole('textbox').first()).toBeVisible();
    await inspect(form, `enquiry form ${locale}`, ['phone', 'desk']);
  }
  await openStudent(priya, 'Aarav Sharma');
  const aarav = await office.privatePage(priya, 'hi-IN');
  await inspect(aarav, 'chat', ['phone', 'desk']);
  await aarav.getByRole('button', { name: 'मेरी पसंद' }).click();
  await inspect(aarav, 'choices', ['phone', 'desk']);
  await aarav.getByRole('button', { name: 'मेरी जानकारी हटाएँ' }).click();
  await inspect(aarav, 'delete everything?', ['phone', 'desk']);
  await aarav.getByRole('button', { name: 'सैंपल फ़ोन' }).click();
  await inspect(aarav, 'sample phone', ['phone']);
  await aarav.getByRole('button', { name: 'मेरी पसंद' }).click();
  await aarav.getByRole('button', { name: 'मेरी जानकारी हटाएँ' }).click();
  await aarav.getByRole('button', { name: 'हाँ, सब हटाएँ' }).click();
  await expect(aarav.getByRole('heading', { name: 'आपकी जानकारी हटा दी गई है' })).toBeVisible();
  await inspect(aarav, 'deleted', ['phone', 'desk']);
  await expect(priya.getByRole('heading', { name: 'This student deleted their details' })).toBeVisible();
  await inspect(priya, 'a deleted record');
  office.quiet(/^phone: 401 \/api\/student\/live$/, /^staff: 410 \/api\/staff\/students\//);
});

test('a counsellor can find a student and answer without touching the mouse', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await expect(priya.getByRole('heading', { name: /Good (morning|afternoon|evening), Priya/ })).toBeVisible();
  await priya.keyboard.press('j');
  await expect(priya.getByRole('heading', { level: 1, name: 'Meera Iyer' })).toBeVisible();
  await priya.keyboard.press('/');
  await priya.keyboard.type('aarav');
  await priya.keyboard.press('Enter');
  await expect(priya.getByRole('heading', { level: 1, name: /Aarav Sharma/ })).toBeVisible();
  await priya.keyboard.press('r');
  await priya.keyboard.type('Haan, instalment mein ho sakti hai.');
  await priya.keyboard.press('Enter');
  await expect(priya.getByRole('main').getByText('Haan, instalment mein ho sakti hai.', { exact: true })).toBeVisible();
  await expect(priya.getByText('Delivered').last()).toBeVisible();
  office.quiet();
});

test('a page whose script did not arrive loads once more, and is never left blank', async ({ browser }) => {
  const { office, page } = await Office.openAs(browser, /^Counsellor/);
  let fail = 1;
  const flaky = (p: Page) => p.route(/\/assets\/(staff|student)-[^/]+\.js$/, (route) => (fail-- > 0 ? route.fulfill({ status: 522, body: '' }) : route.continue()));

  await test.step('the one-time link still works after the second try', async () => {
    await openStudent(page, 'Aarav Sharma');
    const phone = await office.privatePage(page, 'en-IN', flaky);
    await expect(phone.getByRole('textbox')).toBeVisible();
    expect(fail).toBeLessThan(0);
  });
  await test.step('while it keeps failing, it says so and offers a button', async () => {
    const start = await office.context.newPage();
    await flaky(start);
    let loads = 0;
    start.on('request', (r) => { if (r.isNavigationRequest()) loads += 1; });
    fail = 99;
    await start.goto('/');
    await expect(start.getByRole('alert')).toContainText('did not load completely');
    expect(loads).toBe(2);
    fail = 0;
    await start.getByRole('button', { name: 'Load again' }).click();
    await expect(start.getByRole('button', { name: /^Counsellor/ })).toBeVisible();
  });
  office.quiet(/^phone: 522 \/assets\//);
});
