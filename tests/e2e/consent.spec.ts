import { expect, test } from '@playwright/test';
import { Office, openStudent } from './office.ts';

test('a student can say no at any time, and it takes effect at once @live', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await openStudent(priya, 'Aarav Sharma');
  const aarav = await office.privatePage(priya, 'hi-IN');
  const words = 'Kal 5 baje baat karte hain.';

  await test.step('a call that was planned ends when the student stops calls', async () => {
    const about = priya.getByRole('complementary', { name: 'About Aarav Sharma' });
    const asked = priya.getByRole('dialog', { name: 'Replace what is already planned?' });
    // Something is planned already, so one click never pushes it out.
    await priya.getByRole('button', { name: /^Add 5:00/ }).click();
    await expect(asked).toContainText('Finish the Aravali form together');
    await asked.getByRole('button', { name: 'Keep the planned one' }).click();
    await expect(about.getByText('Finish the Aravali form together')).toBeVisible();
    await priya.getByRole('button', { name: /^Add 5:00/ }).click();
    await asked.getByRole('button', { name: 'Replace it' }).click();
    await expect(about.getByText('Call back')).toBeVisible();
    await expect(priya.getByRole('region', { name: "Aarav Sharma's timeline" }).getByText(/^Replaced .*Finish the Aravali form together/)).toBeVisible();
    await aarav.getByRole('button', { name: 'मेरी पसंद' }).click();
    await aarav.getByRole('switch', { name: 'कॉल' }).click();
    await expect(priya.getByText('The planned call was cancelled, because Aarav stopped calls')).toBeVisible();
    await priya.getByRole('button', { name: 'Set a next step' }).click();
    await expect(priya.getByRole('dialog').getByLabel('What will happen?')).toHaveValue('message');
    await priya.keyboard.press('Escape');
  });

  await test.step('choices made one after the other read as one entry, and none is lost', async () => {
    const line = priya.getByRole('region', { name: "Aarav Sharma's timeline" });
    for (const said of ['Aarav stopped SMS', 'Aarav stopped email', 'Aarav allowed SMS and stopped email']) {
      await aarav.getByRole('switch', { name: said.includes('SMS and') || said.endsWith('SMS') ? 'SMS' : 'ईमेल' }).click();
      await expect(line.locator('li[data-kind]').last()).toContainText(said.endsWith('email') && !said.includes('SMS') ? 'stopped SMS and email' : said);
    }
    await line.getByText('All 3 choices, one by one').click();
    await expect(line.locator('[data-kind=choices] li')).toHaveText([/stopped SMS on the private page/, /stopped email on the private page/, /allowed SMS on the private page/]);
  });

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

  await test.step('the student deletes everything, and the record closes in front of the counsellor', async () => {
    const [remove, keep] = [aarav.getByRole('button', { name: 'मेरी जानकारी हटाएँ' }), aarav.getByRole('button', { name: 'मेरी जानकारी रहने दें' })];
    await remove.click();
    await expect(keep).toBeFocused();
    await keep.click();
    await expect(remove).toBeFocused();
    await remove.click();
    const refused = aarav.waitForResponse((r) => r.url().endsWith('/api/student/live') && r.status() === 401);
    await aarav.getByRole('button', { name: 'हाँ, सब हटाएँ' }).click();
    const goodbye = aarav.getByRole('heading', { name: 'आपकी जानकारी हटा दी गई है' });
    await expect(goodbye).toBeFocused();
    // Only the university can delete its own copy, so the page says which one has it.
    await expect(aarav.getByText(/University के पास आपकी जानकारी पहले से है/)).toBeVisible();
    await expect(priya.getByRole('heading', { name: 'This student deleted their details' })).toBeVisible();
    await expect(priya.getByText('Aarav')).toHaveCount(0);
    await priya.getByRole('button', { name: 'Back to my list' }).click();
    await expect(priya.getByText('Planned for today')).toBeVisible();
    // The page asks for its live line once more and is refused. That must not replace the goodbye.
    await refused;
    await expect(goodbye).toBeVisible();
    const arjun = office.context.pages().at(-1)!;
    await arjun.getByRole('tab', { name: 'Activity log' }).click();
    await expect(arjun.getByRole('cell', { name: 'Student deleted their details' })).toBeVisible();
  });
  office.quiet(/^phone: 401 \/api\/student\/live$/, /^staff: 410 \/api\/staff\/students\//);
});
