import { expect, test, type Page } from '@playwright/test';
import { Office, listen, openStudent } from './office.ts';

// Now and then Chrome's own camera process crashes with its made-up camera, also on a page without this app, and
// Chrome then finds no camera until it is started again. A second try starts it again, and the report says "flaky".
test.describe.configure({ retries: 1 });

/** Answers the way a browser does while a meeting app holds the camera, or when the microphone is blocked. 'none' ends it. */
const withhold = (page: Page, what: 'camera' | 'microphone' | 'none') =>
  page.evaluate((held) => {
    const devices = navigator.mediaDevices as MediaDevices & { real?: MediaDevices['getUserMedia'] };
    const real = (devices.real ??= devices.getUserMedia.bind(devices));
    devices.getUserMedia = async (want) => {
      if (held === 'microphone') throw new DOMException('Permission denied', 'NotAllowedError');
      if (held === 'camera' && want?.video) throw new DOMException('Could not start video source', 'NotReadableError');
      return real(want);
    };
  }, what);
/** The browser asks for the microphone, and the person takes their time. The returned function allows it and says what became of the microphone. */
async function hesitate(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const devices = navigator.mediaDevices as MediaDevices & { real?: MediaDevices['getUserMedia'] };
    const real = (devices.real ??= devices.getUserMedia.bind(devices));
    devices.getUserMedia = async (want) => {
      const stream = await real(want);
      await new Promise<void>((allow) => Object.assign(window, { asked: { stream, allow } }));
      return stream;
    };
  });
  return () => page.evaluate(async () => {
    const { stream, allow } = (window as unknown as { asked: { stream: MediaStream; allow: () => void } }).asked;
    allow();
    await new Promise((later) => setTimeout(later, 1000));
    return stream.getTracks().map((t) => t.readyState);
  });
}
/** How many pictures on this page really move: each one has to show two new frames within a second. */
const moving = (page: Page) =>
  page.evaluate(async () => {
    const seen = [...document.querySelectorAll('video')].map((v) => new Promise<number>((done) => {
      setTimeout(() => done(0), 1000);
      v.requestVideoFrameCallback(() => v.requestVideoFrameCallback(() => done(1)));
    }));
    return (await Promise.all(seen)).reduce((a, b) => a + b, 0);
  });

test('one click calls a student who is not online: a reviewer answers in the second window', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await openStudent(priya, 'Aarav Sharma');
  const card = priya.getByRole('region', { name: 'Call with Aarav Sharma' });
  const voice = priya.getByRole('menuitem', { name: /Voice call in the browser/ });
  await priya.getByRole('button', { name: 'Call Aarav' }).click();
  await expect(voice).toContainText("Opens Aarav's page, so you can answer");
  test.skip(!(await voice.isEnabled()), 'Browser calls: no relay is set up at this address');

  await test.step('his page opens, it rings there, and both talk', async () => {
    const [aarav] = await Promise.all([office.context.waitForEvent('page'), voice.click()]);
    listen(aarav, 'aarav', office);
    await aarav.waitForURL(/\/c\//);
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect(card.getByText(/^0:0\d$/)).toBeVisible();
    await card.getByRole('button', { name: 'End call' }).click();
    await card.getByRole('button', { name: 'Close' }).click();
    await aarav.close();
  });

  await test.step('a browser that blocks the window gets a link, and the call still starts by itself', async () => {
    await expect(priya.getByRole('button', { name: 'Be Aarav' })).toBeVisible();
    await priya.evaluate(() => { window.open = () => null; });
    await priya.getByRole('button', { name: 'Call Aarav' }).click();
    await voice.click();
    await expect(priya.getByText('Your browser blocked the second window')).toBeVisible();
    const aarav = await office.phone();
    await aarav.goto((await priya.getByRole('link', { name: "Open Aarav's page" }).getAttribute('href'))!);
    await aarav.getByRole('button', { name: 'काटें' }).click();
    await expect(card.getByText('Declined')).toBeVisible();
    await expect(priya.getByText('Your browser blocked the second window')).toBeHidden();
  });
  office.quiet(/409 .*\/offer$/);
});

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
    for (const page of [priya, aarav]) await expect.poll(() => moving(page)).toBe(2);
    if (test.info().project.name === 'chrome') {
      // Chrome makes up three cameras here, and the second one is a black depth camera. The other side sees the new picture without a new call.
      const lens = () => priya.locator('video').last().evaluate((el: HTMLVideoElement) => (el.srcObject as MediaStream).getVideoTracks()[0]!.label);
      const before = await lens();
      await card.getByRole('button', { name: 'Use another camera' }).click();
      await expect(priya.getByText(/^Now using fake_device_1/)).toBeVisible();
      await card.getByRole('button', { name: 'Use another camera' }).click();
      await expect(priya.getByText(/^Now using fake_device_2/)).toBeVisible();
      expect(await lens()).not.toBe(before);
      for (const page of [priya, aarav]) await expect.poll(() => moving(page)).toBe(2);
    }
    await aarav.getByRole('button', { name: 'कॉल खत्म करें' }).click();
    await expect(card.getByText(/Talked for/)).toBeVisible();
    await card.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('without a camera on one side, the call still carries sound and the other picture', async () => {
    for (const [blind, sees] of [[priya, aarav], [aarav, priya]] as const) {
      await withhold(blind, 'camera');
      await dial(/Video call in the browser/);
      await aarav.getByRole('button', { name: 'उठाएँ' }).click();
      await expect(card.getByText(/^0:0\d$/)).toBeVisible();
      await expect(blind.getByText(blind === priya ? /Aarav can hear you, not see you/ : /Priya तक आपकी आवाज़ पहुँचेगी/)).toBeVisible();
      // Whoever has no camera sees the other one move. The other one sees only themselves.
      for (const page of [blind, sees]) await expect.poll(() => moving(page)).toBe(1);
      await expect(sees.getByText(sees === priya ? 'Aarav has no camera on' : 'Priya का कैमरा चालू नहीं है')).toBeVisible();
      await withhold(blind, 'none');
      await card.getByRole('button', { name: 'End call' }).click();
      await card.getByRole('button', { name: 'Close' }).click();
    }
  });

  await test.step('a camera and a microphone that drop out come back by themselves', async () => {
    await dial(/Video call in the browser/);
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect.poll(() => moving(aarav)).toBe(2);
    await withhold(priya, 'camera');
    const own = priya.getByLabel('Your video');
    // What the browser does when somebody pulls them out.
    await own.evaluate((v: HTMLVideoElement) => {
      for (const track of (v.srcObject as MediaStream).getTracks()) { track.stop(); track.dispatchEvent(new Event('ended')); }
    });
    await expect(card.getByText(/Aarav can hear you, not see you/)).toBeVisible();
    await expect.poll(() => moving(aarav)).toBe(1);
    await withhold(priya, 'none');
    for (const page of [priya, aarav]) await expect.poll(() => moving(page)).toBe(2);
    expect(await own.evaluate((v: HTMLVideoElement) => (v.srcObject as MediaStream).getTracks().map((t) => `${t.kind} ${t.readyState}`).sort())).toEqual(['audio live', 'video live']);
    await card.getByRole('button', { name: 'End call' }).click();
    await card.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('a new call rings on a phone that has not heard yet that the last one ended', async () => {
    await dial(/Voice call in the browser/);
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect(card.getByText(/^0:0\d$/)).toBeVisible();
    const held: Array<() => void> = [];
    await aarav.route('**/api/student/session', (route) => new Promise<void>((done) => held.push(() => { void route.continue(); done(); })));
    await card.getByRole('button', { name: 'End call' }).click();
    await card.getByRole('button', { name: 'Close' }).click();
    await dial(/Voice call in the browser/);
    await expect(card.getByText(/^Ringing/)).toBeVisible();
    // His line is back, and goes from one call straight to the next.
    for (const go of held) go();
    await aarav.unroute('**/api/student/session');
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect(card.getByText(/^0:0\d$/)).toBeVisible();
    await card.getByRole('button', { name: 'End call' }).click();
    await card.getByRole('button', { name: 'Close' }).click();
  });

  await test.step('Cancel while the browser still asks for the microphone: nothing rings and nothing stays open', async () => {
    let allow = await hesitate(priya);
    await dial(/Voice call in the browser/);
    await expect.poll(() => priya.evaluate(() => 'asked' in window)).toBe(true);
    await card.getByRole('button', { name: 'Cancel' }).click();
    await card.getByRole('button', { name: 'Close' }).click();
    expect(await allow()).toEqual(['ended']);
    await expect(card).toBeHidden();
    await expect(aarav.getByRole('dialog')).toBeHidden();
    await withhold(priya, 'none');

    // The same on the student's side, when the counsellor gives up first.
    allow = await hesitate(aarav);
    await dial(/Voice call in the browser/);
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect.poll(() => aarav.evaluate(() => 'asked' in window)).toBe(true);
    await card.getByRole('button', { name: 'Cancel' }).click();
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(aarav.getByRole('dialog')).toBeHidden();
    expect(await allow()).toEqual(['ended']);
    await withhold(aarav, 'none');
  });

  await test.step('a blocked microphone is explained in their own language, and they can answer again', async () => {
    await withhold(aarav, 'microphone');
    await dial(/Voice call in the browser/);
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect(aarav.getByRole('alert')).toHaveText(/माइक्रोफ़ोन बंद है/);
    await withhold(aarav, 'none');
    await aarav.getByRole('button', { name: 'उठाएँ' }).click();
    await expect(card.getByText(/^0:0\d$/)).toBeVisible();
    await expect(aarav.getByRole('alert')).toBeHidden();
    await card.getByRole('button', { name: 'End call' }).click();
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
