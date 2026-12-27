import { expect, test } from '@playwright/test';
import { Office } from './office.ts';

test('the form on a desk tablet forgets every visitor @live', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await priya.getByRole('button', { name: 'Front desk code and enquiry form' }).click();
  const [opened] = await Promise.all([office.context.waitForEvent('page'), priya.getByRole('button', { name: 'Open the desk form' }).click()]);
  const address = opened.url();
  await opened.close();
  await priya.keyboard.press('Escape');

  const tablet = await office.phone();
  await tablet.clock.install();
  await tablet.goto(address);
  const [name, mobile, agree] = [tablet.getByLabel('Full name'), tablet.getByLabel('Mobile number'), tablet.getByRole('checkbox').first()];
  const type = async () => { await name.fill('Devika Menon'); await mobile.fill('5512340987'); };
  const empty = async () => { await expect(name).toHaveValue(''); await expect(mobile).toHaveValue(''); await expect(agree).not.toBeChecked(); };

  await test.step('somebody types a name and a number, and walks away', async () => {
    await type();
    await tablet.clock.fastForward('01:50');
    await expect(name).toHaveValue('Devika Menon');
    await tablet.clock.fastForward('00:15');
    await empty();
  });

  await test.step('somebody sends the form, and the next visitor finds an empty one', async () => {
    await type();
    await tablet.getByLabel(/Course/).selectOption('mba');
    await tablet.getByRole('radio', { name: 'I am the student, 18 or older' }).check({ force: true });
    await agree.check();
    await tablet.getByRole('button', { name: 'Ask for help' }).click();
    await expect(tablet.getByText('a counsellor will call your name')).toBeVisible();
    await expect(tablet.locator('body')).not.toContainText('Devika');
    expect(await tablet.context().cookies()).toEqual([]);
    await tablet.clock.fastForward('00:15');
    await empty();
  });

  await test.step('the counsellor has the visitor on screen, as a walk-in', async () => {
    await priya.getByRole('region', { name: 'New for you' }).getByRole('button', { name: /Devika Menon/ }).click();
    await expect(priya.getByRole('heading', { level: 1, name: /Devika Menon/ })).toBeVisible();
    await expect(priya.getByText(/walk-in/i).first()).toBeVisible();
  });
  office.quiet();
});
