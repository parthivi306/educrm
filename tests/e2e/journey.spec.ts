import { expect, test } from '@playwright/test';
import { Office } from './office.ts';

test('one student, from the enquiry form to enrolled @live', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  const student = await office.phone();

  await test.step('the form asks for consent before anything is stored', async () => {
    await student.goto(`${office.studentOrigin}/e/${office.id}`);
    await student.getByLabel('Full name').fill('Nitin Verma');
    await student.getByLabel('Mobile number').fill('5512345678');
    await student.getByLabel(/Course/).selectOption('mba');
    await student.getByRole('radio', { name: 'हिंदी' }).check({ force: true });
    await student.getByRole('radio', { name: 'I am the student, 18 or older' }).check({ force: true });
    await student.getByRole('button', { name: 'Ask for help' }).click();
    await expect(student.getByRole('checkbox').first()).toHaveAttribute('aria-invalid', 'true');
    await student.getByRole('checkbox').first().check();
    await student.getByRole('button', { name: 'Ask for help' }).click();
    await student.waitForURL(/\/c\//);
    await expect(student.getByText('Online MBA, Hindi')).toBeVisible();
  });

  await test.step('a Hindi speaker with room is offered the student, and accepts', async () => {
    await priya.getByRole('region', { name: 'New for you' }).getByRole('button', { name: /Nitin Verma/ }).click();
    await expect(priya.getByText(/Hindi · 6 of 12 places in use/).first()).toBeVisible();
    await priya.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(student.getByText(/Priya is helping you|काउंसलर: Priya/)).toBeVisible();
  });

  await test.step('chat travels both ways without a refresh', async () => {
    await priya.getByPlaceholder(/Write to Nitin/).fill('Namaste Nitin, main Priya. Aap job karte hain?');
    await priya.getByPlaceholder(/Write to Nitin/).press('Enter');
    await expect(student.getByText('Namaste Nitin, main Priya. Aap job karte hain?')).toBeVisible();
    await student.getByRole('textbox').fill('Haan. Mera naya number 98765 43210 hai.');
    await student.getByRole('button', { name: /^(Send|भेजें)$/ }).click();
    await expect(priya.getByRole('region', { name: "Nitin Verma's timeline" }).getByText('Haan. Mera naya number [phone number hidden] hai.')).toBeVisible();
    await expect(priya.locator('main')).not.toContainText('98765');
    await expect(priya.getByRole('group', { name: 'Stage' }).locator('[aria-current]')).toHaveText(/Contacted/);
  });

  await test.step('the outcome and the next step are saved together', async () => {
    await priya.getByRole('button', { name: 'Record outcome' }).click();
    const dialog = priya.getByRole('dialog');
    await dialog.getByLabel('In a few words').fill('Works full-time. Wants weekend classes and a fee in parts.');
    await dialog.getByRole('button', { name: /Tomorrow/ }).first().click();
    await dialog.getByRole('button', { name: /^Save/ }).click();
    await expect(dialog).toBeHidden();
    await expect(priya.getByRole('group', { name: 'Stage' }).locator('[aria-current]')).toHaveText(/Counselled/);
  });

  await test.step('two programmes are compared and sent as a card', async () => {
    await priya.getByRole('button', { name: 'Compare and add' }).click();
    const dialog = priya.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: /Aravali/ }).check();
    await dialog.getByRole('checkbox', { name: /Sahyadri/ }).check();
    await dialog.getByRole('button', { name: /^Send/ }).click();
    await expect(dialog).toBeHidden();
    await expect(student.getByText('Aravali Online University').first()).toBeVisible();
  });

  await test.step('the student taps the one to apply to, and it joins the shortlist', async () => {
    await student.getByRole('article').filter({ hasText: 'Aravali' }).getByRole('button', { name: /I want this one|मुझे यह चाहिए/ }).click();
    await expect(student.getByText(/Your choice\.|आपकी पसंद।/)).toBeVisible();
    await expect(priya.getByText("Nitin's choice")).toBeVisible();
    await expect(priya.getByRole('button', { name: /Nitin Verma.*Chose Aravali Online University/ })).toBeVisible();
  });

  await test.step('details go to the university only after the student agrees', async () => {
    await expect(priya.getByRole('button', { name: 'Share now' })).toHaveCount(0);
    await priya.getByRole('button', { name: 'Ask to share' }).first().click();
    await priya.getByRole('button', { name: 'Ask Nitin' }).click();
    await student.getByRole('button', { name: /Yes, share|हाँ, भेजें/ }).click();
    await priya.getByRole('button', { name: 'Share now' }).click();
    await expect(priya.getByText(/Received by a test inbox/)).toBeVisible();
  });

  await test.step('progress names its source, and the stage follows', async () => {
    for (const [stage, now] of [['Application started', 'Applying'], ['Enrolled', 'Enrolled']] as const) {
      await priya.getByRole('button', { name: 'Update progress' }).first().click();
      const dialog = priya.getByRole('dialog');
      await dialog.getByRole('radio', { name: stage }).check({ force: true });
      // Saying that a university enrolled somebody needs a source. Starting a form doesn't.
      if (stage === 'Enrolled') {
        await expect(dialog.getByRole('button', { name: 'Save progress' })).toBeDisabled();
        await dialog.getByRole('radio', { name: 'Seen on the university portal with the student' }).check({ force: true });
      }
      await dialog.getByRole('button', { name: /^Save/ }).click();
      await expect(dialog).toBeHidden();
      await expect(priya.getByRole('group', { name: 'Stage' }).locator('[aria-current]')).toHaveText(new RegExp(now));
    }
  });

  await test.step('the manager sees one more enrolment and no name', async () => {
    const arjun = await office.signIn('Arjun Rao');
    await expect(arjun.getByRole('row', { name: /Enrolled 7/ }).first()).toBeVisible();
    await expect(arjun.locator('main')).not.toContainText('Nitin');
  });
  office.quiet();
});
