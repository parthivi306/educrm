import { expect, test, type Page } from '@playwright/test';
import { Office, listen } from './office.ts';

test('new people, repeat enquiries, and a counsellor who leaves', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');

  await test.step('an unknown number on WhatsApp becomes an enquiry with only WhatsApp allowed', async () => {
    await priya.getByRole('button', { name: 'Open the guide' }).click();
    await priya.getByRole('button', { name: /unknown number writes/ }).click();
    await expect(priya.getByText(/Only WhatsApp is allowed until they agree/)).toBeVisible();
    await priya.getByRole('button', { name: 'Close the guide' }).click();
    await priya.getByRole('region', { name: 'New for you' }).getByRole('button').first().click();
    await priya.getByRole('button', { name: 'Accept', exact: true }).click();
    // Gone once the screen has read the record again. A change made before that is refused as out of date.
    await expect(priya.getByRole('button', { name: 'Accept', exact: true })).toHaveCount(0);
    await priya.getByRole('radio', { name: 'SMS' }).click();
    await expect(priya.getByText(/has not allowed SMS yet/)).toBeVisible();
    await expect(priya.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  });

  await test.step('a wrong course passes to the other team with the whole timeline', async () => {
    await priya.getByRole('button', { name: 'Correct', exact: true }).click();
    const dialog = priya.getByRole('dialog');
    await dialog.getByLabel('Course').selectOption('bca');
    await dialog.getByLabel('Who enquired?').selectOption('self');
    await dialog.getByText(/^Pass .+ to that team/).click();
    await dialog.getByRole('button', { name: 'Save and pass on' }).click();
    await expect(priya.getByText(/went to the After 12th team, with the whole timeline/)).toBeVisible();
    await expect(priya.getByRole('heading', { name: /Good (morning|afternoon|evening), Priya/ })).toBeVisible();
  });

  await test.step("typing someone else's number never opens their conversation", async () => {
    const stranger = await office.phone();
    await stranger.goto(`${office.studentOrigin}/e/${office.id}`);
    await stranger.getByRole('button', { name: 'Fill it in for me' }).click();
    await stranger.getByLabel('Full name').fill('Arav S.');
    await stranger.getByLabel('Mobile number').fill('5500007919');
    await stranger.getByRole('checkbox').first().check();
    await stranger.getByRole('button', { name: 'Ask for help' }).click();
    await stranger.waitForURL(/\/c\//);
    await expect(stranger.getByText('papa bhi honge')).toHaveCount(0);
    await priya.getByRole('button', { name: /Same person\?/ }).click();
    await priya.getByRole('button', { name: 'Same person, join them' }).click();
    await expect(priya.getByRole('heading', { level: 1, name: /Aarav Sharma/ })).toBeVisible();
    await expect(stranger.getByRole('heading', { name: 'Carry on from your phone' })).toBeVisible();
    await expect(stranger.locator('body')).not.toContainText('Aarav');
  });

  await test.step("the lead stops a counsellor's access, which clears that screen, and shares out the students in one step", async () => {
    const kabir = await office.enter('kabir');
    await expect(kabir.getByRole('heading', { name: /Good (morning|afternoon|evening), Kabir/ })).toBeVisible();
    const neha = await office.signIn('Neha Kapoor');
    await neha.getByRole('link', { name: /^People/ }).click();
    await neha.getByRole('button', { name: 'Stop access for Kabir Mehta' }).click();
    await neha.getByRole('dialog').getByRole('textbox').fill('Last working day');
    await neha.getByRole('dialog').getByRole('button', { name: 'Stop access' }).click();
    await expect(neha.getByRole('row', { name: /Kabir Mehta/ })).toContainText('Stopped');
    await expect(kabir.getByRole('heading', { name: 'You can no longer sign in here' })).toBeVisible();
    await expect(kabir.getByText('Student details have been cleared from this screen.')).toBeVisible();
    await neha.getByRole('link', { name: 'Team' }).click();
    await expect(neha.getByText(/Kabir Mehta can't sign in any more, and has 6 students/)).toBeVisible();
    await neha.getByRole('button', { name: 'Share them out' }).click();
    await expect(neha.getByText(/Kabir Mehta can't sign in any more/)).toHaveCount(0);
    await expect(neha.getByText(/Kabir's access is stopped/)).toHaveCount(0);
  });
  // The stranger's page is closed on purpose, and so is Kabir's, which the browser reports as a refused request.
  office.quiet(/phone: 401 \/api\/student\/(session|live)/, /phone: WebSocket connection .* HTTP Authentication failed/, /kabir: 40[13] \/api\/staff\//);
});

test('IT prepares an account, the manager opens it, and the new counsellor is offered the next student', async ({ browser }) => {
  const office = await Office.open(browser);
  const rahul = await office.signIn('Rahul Verma');
  await rahul.getByRole('button', { name: 'Add a person' }).click();
  const form = rahul.getByRole('dialog', { name: 'Add a person' });
  await form.getByLabel('Full name').fill('Priya Menon');
  // There is a priya already.
  await expect(form.getByLabel('Login')).toHaveValue('priya.m');
  await form.getByLabel('Team', { exact: true }).selectOption({ label: 'After graduation' });
  await form.getByRole('button', { name: 'Add and get a start code' }).click();
  const given = rahul.getByRole('dialog', { name: 'Start code for Priya Menon' });
  const code = await given.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/).innerText();

  await test.step('until somebody says yes, the start code opens nothing', async () => {
    await expect(given.getByText('Waiting for a yes')).toBeVisible();
    const early = await office.context.newPage();
    await early.goto(`${office.door}#start=priya.m`);
    await early.getByLabel('Start code').fill(code);
    await early.getByLabel('New password').fill('seven mangoes on a train');
    await early.getByRole('button', { name: 'Save and continue' }).click();
    await expect(early.getByText(/your manager or team lead has not approved it yet/)).toBeVisible();
    await early.close();
  });

  const [arjun] = await Promise.all([office.context.waitForEvent('page'), given.getByRole('button', { name: 'Approve it as the manager' }).click()]);
  await test.step('one click opens the manager in a tab of their own, and the manager decides', async () => {
    listen(arjun, 'arjun', office);
    await expect(arjun.getByText('2 people wait for your yes')).toBeVisible();
    await arjun.getByRole('button', { name: 'Decide' }).click();
    const card = arjun.getByRole('listitem').filter({ hasText: 'Priya Menon' });
    await expect(card).toContainText('New counsellor, After graduation');
    await expect(card).toContainText(/Asked by\s*Rahul Verma/);
    await card.getByRole('button', { name: 'Approve Priya Menon' }).click();
    await expect(arjun.getByRole('status').filter({ hasText: 'Priya Menon can sign in now' })).toBeVisible();
    await expect(arjun.getByRole('row', { name: /Priya Menon/ })).toContainText('Has not started yet');
  });

  // IT's dialog is still open, and has heard the yes.
  const [page] = await Promise.all([office.context.waitForEvent('page'), given.getByRole('button', { name: 'Try it as Priya' }).click()]);
  await expect(page.getByLabel('Login')).toHaveValue('priya.m');
  await page.getByLabel('Start code').fill(code);
  await page.getByLabel('New password').fill('priya.m is my password');
  await expect(page.getByText('Leave your own name out of it.')).toBeVisible();
  await page.getByLabel('New password').fill('seven mangoes on a train');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.getByRole('button', { name: /One-time code/ }).click();
  await expect(page.getByLabel('One-time code')).toHaveValue(/^\d{3} ?\d{3}$/);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Good (morning|afternoon|evening), Priya/ })).toBeVisible();

  const neha = await office.signIn('Neha Kapoor');
  await neha.getByRole('button', { name: 'Guide', exact: true }).click();
  await neha.getByText('Bring in somebody new').click();
  await neha.getByRole('button', { name: 'An unknown number writes on WhatsApp' }).click();
  await expect(neha.getByText(/so Priya was asked first/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'New for you' })).toBeVisible();

  await arjun.getByRole('button', { name: 'More about Priya Menon' }).click();
  await arjun.getByRole('menuitem', { name: /See the activity/ }).click();
  await expect(arjun.getByRole('cell', { name: 'Chose a password' }).first()).toBeVisible();
  // The code that was tried too early.
  office.quiet(/^staff: 403 \/api\/open\//);
});

test('who may work here: the lead decides about the own counsellors, the manager about everybody', async ({ browser }) => {
  const office = await Office.open(browser);
  const neha = await office.signIn('Neha Kapoor');
  const arjun = await office.signIn('Arjun Rao');
  const rahul = await office.signIn('Rahul Verma');
  const row = (page: Page, name: string) => page.getByRole('row', { name: new RegExp(name) });

  await test.step('the lead reads only the own counsellors, and refuses one', async () => {
    await expect(neha.getByText('Isha Bansal waits for your yes')).toBeVisible();
    await neha.getByRole('button', { name: 'Decide' }).click();
    for (const name of ['Priya Nair', 'Kabir Mehta', 'Sana Qureshi']) await expect(row(neha, name)).toBeVisible();
    for (const name of ['Dev', 'Tara', 'Vikram', 'Arjun Rao', 'Rahul Verma']) await expect(row(neha, name)).toHaveCount(0);
    await neha.getByRole('button', { name: 'Refuse Isha Bansal' }).click();
    await expect(neha.getByRole('heading', { name: 'Nobody is waiting for your yes' })).toBeVisible();
    await expect(row(neha, 'Isha Bansal')).toContainText('Stopped');
  });

  await test.step('the manager reads everybody, still without one student name', async () => {
    await arjun.getByRole('link', { name: /^People/ }).click();
    for (const name of ['Priya Nair', 'Vikram', 'Rahul Verma']) await expect(row(arjun, name)).toBeVisible();
    await expect(arjun.locator('main')).not.toContainText('Aarav');
    // Nobody can be left without a manager, and nobody decides about themselves.
    await expect(row(arjun, 'Arjun Rao')).toContainText('You');
    await expect(arjun.getByRole('button', { name: 'Stop access for Arjun Rao' })).toHaveCount(0);
    await arjun.getByRole('button', { name: 'Give access back to Isha Bansal' }).click();
    await expect(row(arjun, 'Isha Bansal')).toContainText('Has not started yet');
  });

  await test.step('IT asks for a new role, and nothing changes until the manager says yes', async () => {
    await rahul.getByRole('button', { name: 'Access for Vikram Sethi' }).click();
    await rahul.getByRole('menuitem', { name: /Change details/ }).click();
    const form = rahul.getByRole('dialog');
    await form.getByRole('radio', { name: 'Manager' }).check({ force: true });
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(rahul.getByText('Asked. Nothing changes until somebody says yes.')).toBeVisible();
    const card = arjun.getByRole('listitem').filter({ hasText: 'Vikram Sethi' });
    await expect(card).toContainText(/Team lead, After 12th.*Manager/);
    await expect(row(arjun, 'Vikram Sethi')).toContainText('Team lead');
    await card.getByRole('button', { name: 'Refuse Vikram Sethi' }).click();
    await expect(card).toHaveCount(0);
    await expect(row(arjun, 'Vikram Sethi')).toContainText('Team lead');
  });

  await test.step('the manager stops IT as well, and the log says who did it and why', async () => {
    await arjun.getByRole('button', { name: 'Stop access for Rahul Verma' }).click();
    await arjun.getByRole('dialog').getByRole('textbox').fill('Left the company');
    await arjun.getByRole('dialog').getByRole('button', { name: 'Stop access' }).click();
    await expect(rahul.getByRole('heading', { name: 'You can no longer sign in here' })).toBeVisible();
    await arjun.getByRole('link', { name: 'Security' }).click();
    await arjun.getByRole('tab', { name: 'Activity log' }).click();
    const line = arjun.getByRole('row').filter({ hasText: 'Stopped somebody’s access' }).first();
    await expect(line).toContainText('Arjun Rao');
    await expect(line).toContainText('Left the company');
  });
  office.quiet(/Rahul Verma: 40[13] \/api\/staff\//);
});

test('IT connects the form on the office’s own website, and its enquiries join the queue', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  const rahul = await office.signIn('Rahul Verma');
  await rahul.getByRole('button', { name: 'Connect a form' }).click();
  await rahul.getByRole('button', { name: 'Fill in an example' }).click();
  await rahul.getByRole('button', { name: 'Connect and get a key' }).click();
  const given = rahul.getByRole('dialog', { name: 'Contact page is connected' });
  const request = await given.getByLabel('Request to send').innerText();
  await given.getByRole('button', { name: 'Send a test enquiry' }).click();
  await expect(given.getByText('Reema Joshi is in the queue')).toBeVisible();
  const [page] = await Promise.all([office.context.waitForEvent('page'), given.getByRole('button', { name: 'Open her page' }).click()]);
  await expect(page.getByText('Kal subah 11 baje call karna, fees samajhni hai.')).toBeVisible();
  await given.getByRole('button', { name: 'Done' }).click();

  await priya.getByRole('region', { name: 'New for you' }).getByRole('button', { name: /Reema Joshi/ }).click();
  await priya.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(priya.getByText(/Reema asked for a call: .*11:00 am/)).toBeVisible();
  await priya.getByText('What Reema agreed to').click();
  await expect(priya.getByText(/I agree that a counsellor may call me or send me a WhatsApp message/)).toBeVisible();

  // The same request again, now from the website's own server: no browser, no cookie, only the key.
  const [address, key] = [/^POST (\S+)/.exec(request)![1]!, /Bearer (\S+)/.exec(request)![1]!];
  const website = (id: string) => rahul.request.post(address, { headers: { authorization: `Bearer ${key}` }, data: { id, name: 'Omar Sheikh', mobile: '55000 12345', consent: true } });
  expect((await website('77')).ok()).toBe(true);
  await rahul.getByRole('region', { name: 'Website forms' }).getByRole('button', { name: 'Switch off' }).click();
  await expect(rahul.getByRole('region', { name: 'Website forms' }).getByText('Off', { exact: true })).toBeVisible();
  expect((await website('78')).status()).toBe(401);
  office.quiet();
});
