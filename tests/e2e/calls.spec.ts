import { expect, test, type Page } from '@playwright/test';
import { Office, openStudent } from './office.ts';

const frames = (page: Page) => page.evaluate(() => [...document.querySelectorAll('video')].map((v) => ({ wide: v.videoWidth, at: v.currentTime })));

test('phone, voice and video calls land on the timeline @live', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await openStudent(priya, 'Aarav Sharma');
  // Aarav asked for Hindi, so his page speaks Hindi.
  const aarav = await office.privatePage(priya);
  const dial = async (kind: RegExp) => {
    await priya.getByRole('button', { name: 'Call Aarav' }).click();
    await priya.getByRole('menuitem', { name: kind }).click();
  };
  const card = priya.getByRole('region', { name: 'Call with Aarav Sharma' });

  await test.step('a phone call says it is simulated and shows no number', async () => {
    await dial(/Phone call/);
    await expect(card.getByText('Simulated')).toBeVisible();
    await expect(card).not.toContainText(/\d{4}/);
    await card.getByRole('button', { name: 'Pick up as Aarav' }).click();
    await expect(card.getByText(/^0:0[2-9]$/)).toBeVisible();
    await card.getByRole('button', { name: 'End call' }).click();
    await card.getByRole('button', { name: 'Record outcome' }).click();
    await expect(priya.getByRole('dialog')).toBeVisible();
    await expect(card).toBeHidden();
    await priya.keyboard.press('Escape');
  });

  await priya.getByRole('button', { name: 'Call Aarav' }).click();
  const canCall = await priya.getByRole('menuitem', { name: /Video call in the browser/ }).isEnabled();
  await priya.keyboard.press('Escape');
  if (!canCall) {
    // A deployed site needs a relay for this. The menu says so instead of trying and failing.
    test.info().annotations.push({ type: 'not tested', description: 'Browser calls: no relay is set up at this address' });
    return;
  }

  await test.step('a video call carries moving pictures both ways', async () => {
    await dial(/Video call in the browser/);
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect(card.getByText(/^0:0\d$/)).toBeVisible();
    for (const page of [priya, aarav]) {
      await expect.poll(async () => (await frames(page)).filter((v) => v.wide > 0 && v.at > 0.5).length).toBe(2);
      const [before] = await frames(page);
      await expect.poll(async () => (await frames(page))[0]!.at).toBeGreaterThan(before!.at);
    }
    await aarav.getByRole('button', { name: 'कॉल खत्म करें' }).click();
    await expect(card.getByText(/Talked for/)).toBeVisible();
    await card.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('a voice call the student declines is written down as declined', async () => {
    await dial(/Voice call in the browser/);
    await aarav.getByRole('button', { name: 'काटें' }).click();
    await expect(card.getByText('Declined')).toBeVisible();
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(priya.getByText('Aarav declined')).toBeVisible();
  });

  await test.step('the call buttons go quiet when the student stops calls', async () => {
    await aarav.getByRole('button', { name: 'मेरी पसंद' }).click();
    await aarav.getByRole('switch', { name: 'कॉल' }).click();
    await expect(priya.getByText('Aarav stopped calls').first()).toBeVisible();
    await priya.getByRole('button', { name: 'Call Aarav' }).click();
    await expect(priya.getByRole('menuitem', { name: /Phone call/ })).toBeDisabled();
  });
  // Aarav can decline before the counsellor's browser has sent its connection details, which are then refused.
  office.quiet(/409 .*\/offer$/);
});
