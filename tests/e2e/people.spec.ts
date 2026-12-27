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
