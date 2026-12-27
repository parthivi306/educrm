import { expect, test } from '@playwright/test';
import { Office, openStudent } from './office.ts';

test('a student can say no at any time, and it takes effect at once @live', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await openStudent(priya, 'Aarav Sharma');
  const aarav = await office.privatePage(priya, 'hi-IN');
  const words = 'Kal 5 baje baat karte hain.';

  await test.step('a message already scheduled is stopped when permission is withdrawn', async () => {
    await priya.getByRole('radio', { name: 'WhatsApp' }).click();
    await priya.getByPlaceholder(/Write to Aarav/).fill(words);
    await priya.getByRole('button', { name: 'Send later' }).click();
    await priya.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(priya.getByText(/Goes out/)).toBeVisible();
    await aarav.getByRole('button', { name: 'मेरी पसंद' }).click();
    await aarav.getByRole('switch', { name: 'WhatsApp' }).click();
    await expect(priya.getByText('Aarav stopped WhatsApp').first()).toBeVisible();
    await office.moveClock(priya, '1 day on');
    await expect(priya.getByText(/Nothing was sent, and the contact was never read/)).toBeVisible();
    await aarav.getByRole('button', { name: 'सैंपल फ़ोन' }).click();
    await expect(aarav.getByText(words)).toHaveCount(0);
  });

  await test.step('sharing is agreed, used, then taken back', async () => {
    await priya.getByRole('button', { name: 'Ask to share' }).first().click();
    await priya.getByRole('button', { name: 'Ask Aarav' }).click();
    await aarav.getByRole('button', { name: /चैट$/ }).click();
    await aarav.getByRole('button', { name: 'हाँ, भेजें' }).click();
    await priya.getByRole('button', { name: 'Share now' }).click();
    await expect(priya.getByText(/Received by a test inbox/)).toBeVisible();
    await aarav.getByRole('button', { name: 'मेरी पसंद' }).click();
    await aarav.getByRole('button', { name: 'सहमति वापस लें' }).click();
    await expect(priya.getByText('Tell them permission was withdrawn.')).toBeVisible();
    await expect(priya.getByRole('button', { name: 'Share now' })).toHaveCount(0);
  });

  await test.step('the manager can see the evidence, without a name or number', async () => {
    const arjun = await office.signIn('Arjun Rao');
    await arjun.getByRole('link', { name: 'Security' }).click();
    await arjun.getByRole('tab', { name: 'Stopped messages' }).click();
    await arjun.getByRole('button', { name: 'See the evidence' }).first().click();
    const dialog = arjun.getByRole('dialog');
    await expect(dialog.getByText('Times the contact was read')).toBeVisible();
    await expect(dialog.getByText('0', { exact: true })).toHaveCount(2);
    await expect(dialog).not.toContainText('Aarav');
    await arjun.keyboard.press('Escape');
    await arjun.getByRole('button', { name: 'Check the log' }).click();
    await expect(arjun.getByText(/entries checked. None was changed or removed/)).toBeVisible();
  });
  office.quiet();
});
