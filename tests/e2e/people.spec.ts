import { expect, test } from '@playwright/test';
import { Office } from './office.ts';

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

  await test.step("when a counsellor's account is switched off, the lead shares out the students in one step", async () => {
    const rahul = await office.signIn('Rahul Verma');
    await rahul.getByRole('button', { name: 'Access for Kabir Mehta' }).click();
    await rahul.getByRole('menuitem', { name: 'Switch the account off' }).click();
    const neha = await office.signIn('Neha Kapoor');
    await expect(neha.getByText(/Kabir Mehta has left, with 6 students/)).toBeVisible();
    await neha.getByRole('button', { name: 'Share them out' }).click();
    await expect(neha.getByText(/Kabir Mehta has left/)).toHaveCount(0);
    await expect(neha.getByText(/Kabir no longer has an account/)).toHaveCount(0);
  });
  // The stranger's page is closed on purpose, which the browser reports as a refused request.
  office.quiet(/phone: 401 \/api\/student\/(session|live)/);
});

test('IT adds a counsellor, who chooses a password alone and is offered the next student', async ({ browser }) => {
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

  const arjun = await office.signIn('Arjun Rao');
  await arjun.getByRole('link', { name: 'Security' }).click();
  await arjun.getByRole('tab', { name: /Alerts/ }).click();
  await expect(arjun.getByText('IT added a new person')).toBeVisible();
  office.quiet();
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
