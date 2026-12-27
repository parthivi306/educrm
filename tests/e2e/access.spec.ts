import { expect, test } from '@playwright/test';
import { Office, approveAsIt, inChrome, numberOn, openStudent, signInWithCode } from './office.ts';

test('only a registered browser, a known network and the right person open a record @live', async ({ browser }) => {
  const office = await Office.open(browser);
  // His screen gets its live line late, so the browser below starts waiting before anybody could tell him.
  await office.context.route('**/api/staff/live', async (r) => { await new Promise((f) => setTimeout(f, 2_500)); await r.continue(); }, { times: 1 });
  const rahul = await office.signIn('Rahul Verma');

  // Priya's own laptop: a second browser that shares nothing with the first.
  const laptop = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const priya = await laptop.newPage();
  // A stand-in for a fingerprint reader. Only Chrome offers one to tests, so Firefox signs in with a one-time code.
  const passkeys = inChrome(browser);
  if (passkeys) {
    const cdp = await laptop.newCDPSession(priya);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  }

  await test.step('a new browser waits for IT, who must type the number on its screen', async () => {
    await priya.goto(office.door);
    const number = (await priya.getByLabel(/^Number \d/).innerText()).replace(/\D/g, '');
    await expect(rahul.getByRole('heading', { name: '1 browser waiting for approval' })).toBeVisible();
    await rahul.getByRole('button', { name: 'Approve', exact: true }).click();
    const dialog = rahul.getByRole('dialog');
    await dialog.getByLabel('Asset tag').fill('GGN-022');
    await dialog.getByRole('checkbox', { name: 'Priya Nair' }).check({ force: true });
    await dialog.getByLabel('Number on their screen').fill(number === '111111' ? '222222' : '111111');
    await dialog.getByRole('button', { name: 'Approve browser' }).click();
    await expect(dialog.getByText(/numbers don't match/)).toBeVisible();
    await dialog.getByLabel('Number on their screen').fill(number);
    await dialog.getByRole('button', { name: 'Approve browser' }).click();
    await expect(dialog).toBeHidden();
    await expect(priya.getByRole('button', { name: /Priya Nair/ })).toBeVisible();
  });

  await test.step('it works only for the person IT chose', async () => {
    await priya.getByRole('button', { name: /Neha Kapoor/ }).click();
    await expect(priya.getByText('This browser is registered to someone else.')).toBeVisible();
  });

  await test.step('a passkey is made once and used from then on', async () => {
    if (!passkeys) {
      await signInWithCode(priya, 'Priya Nair');
      return openStudent(priya, 'Aarav Sharma');
    }
    await priya.getByRole('button', { name: /Priya Nair/ }).click();
    await priya.getByRole('button', { name: /Create a passkey/ }).click();
    await priya.waitForURL(/\/w\/[^/]+\/[^/]+/);
    await priya.getByRole('button', { name: /Priya Nair|Your account/ }).click();
    await priya.getByRole('menuitem', { name: 'Sign out' }).click();
    await priya.waitForURL(office.door);
    await priya.getByRole('button', { name: /Priya Nair/ }).click();
    await priya.getByRole('button', { name: /Use my passkey/ }).click();
    await priya.waitForURL(/\/w\/[^/]+\/[^/]+/);
    await openStudent(priya, 'Aarav Sharma');
  });

  await test.step('a copied session opens nothing on another computer', async () => {
    const thief = await browser.newContext();
    await thief.addCookies(await laptop.cookies());
    const page = await thief.newPage();
    await page.goto(priya.url());
    await expect(page.getByText(/couldn't prove who it is|You are signed out|isn’t registered with the office/)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Aarav');
    await thief.close();
  });

  await test.step('removing the browser clears its screen at once', async () => {
    const row = rahul.getByRole('listitem').filter({ hasText: 'GGN-022' });
    await row.getByRole('button', { name: 'Remove' }).click();
    await rahul.getByRole('dialog').getByRole('textbox').fill('Laptop reported lost');
    await rahul.getByRole('button', { name: 'Remove browser' }).click();
    await expect(priya.getByRole('heading', { name: 'This browser no longer has access' })).toBeVisible();
    await expect(priya.locator('body')).not.toContainText('Aarav');
    await priya.reload();
    await expect(priya.locator('body')).not.toContainText('Aarav');
  });
  // The number typed wrongly on purpose.
  office.quiet(/422 .*\/approve$/);
});

test('the manager removes the browser everybody sits at, and it comes back only as a new one', async ({ browser }) => {
  const { office, page: arjun } = await Office.openAs(browser, /^Manager/);
  const priya = await office.enter('priya');
  await arjun.getByRole('link', { name: 'Access' }).click();
  await arjun.getByRole('listitem').filter({ hasText: 'GGN-014' }).getByRole('button', { name: 'Remove' }).click();
  await arjun.getByRole('dialog').getByRole('textbox').fill('Laptop reported lost');
  await arjun.getByRole('button', { name: 'Remove browser' }).click();
  for (const page of [arjun, priya]) await expect(page.getByRole('heading', { name: 'This browser no longer has access' })).toBeVisible();
  await arjun.getByRole('button', { name: 'Register this browser again' }).click();
  // IT's own computer was not removed, and approves the new request.
  await approveAsIt(office.it, await numberOn(arjun));
  await signInWithCode(arjun, 'Arjun Rao');
  // The second tab asks too, and leaves the new key of the first one alone.
  await priya.getByRole('button', { name: 'Register this browser again' }).click();
  await signInWithCode(priya, 'Priya Nair');
  await arjun.reload();
  await expect(arjun.getByRole('link', { name: 'Security' })).toBeVisible();
  office.quiet(/^(staff|priya): 40[13] \/api\/(staff|open)\//);
});

test('every break-in check in the guide is refused by the server', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await priya.getByRole('button', { name: 'Guide', exact: true }).click();
  await priya.getByText('Try to break in').click();
  await priya.getByRole('button', { name: /^Run all 8 checks$/ }).click();
  await expect(priya.getByText('Refused', { exact: true })).toHaveCount(8);
  const arjun = await office.signIn('Arjun Rao');
  await arjun.getByRole('link', { name: 'Security' }).click();
  await expect(arjun.getByRole('heading', { name: /alerts? to look at/ })).toBeVisible();
});

test('signing in with a wrong password or code says what to do and opens nothing', async ({ browser }) => {
  const office = await Office.open(browser);
  const page = await office.context.newPage();
  await page.goto(office.door);
  await page.getByText('Sign in by typing, or as someone else').click();
  await page.getByLabel('Login').fill('priya');
  await page.getByLabel('Password').fill('not-the-password');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(/^Sign-in didn't work\. Check your details/)).toBeVisible();
  await page.getByRole('button', { name: /Priya Nair/ }).click();
  await page.getByRole('button', { name: /One-time code/ }).click();
  await expect(page.getByLabel('One-time code')).toHaveValue(/\d/);
  await page.getByLabel('One-time code').fill('000000');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/^That code didn't work/)).toBeVisible();
  await page.reload();
  await signInWithCode(page, 'Priya Nair');
  await expect(page.getByText('Aarav Sharma').first()).toBeVisible();
});

test('a screen nobody is using warns for a minute, then signs itself out', async ({ browser }) => {
  const office = await Office.open(browser);
  const page = await office.context.newPage();
  // The page's own clock, so that an hour and a half passes in a moment.
  await page.clock.install();
  await page.goto(office.door);
  await signInWithCode(page, 'Priya Nair');
  await openStudent(page, 'Aarav Sharma');
  const warning = page.getByRole('dialog', { name: 'Are you still there?' });

  await page.clock.fastForward('01:28:50');
  await expect(warning).toBeHidden();
  await page.clock.fastForward('00:30');
  await expect(warning).toContainText(/signs out in \d+ s/);
  await warning.getByRole('button', { name: "I'm here" }).click();
  await expect(warning).toBeHidden();

  // Somebody was there, so the time starts again.
  await page.clock.fastForward('01:28:50');
  await expect(warning).toBeHidden();
  // Only this page's clock ran ahead, so its first try is refused as too old. It then uses the server's time.
  const ended = page.waitForResponse((r) => r.url().endsWith('/api/staff/signout') && r.ok());
  await page.clock.fastForward('02:00');
  await ended;
  await expect(page.getByRole('heading', { name: 'Signed out after a quiet period' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Aarav');
  await page.goBack();
  await expect(page.locator('body')).not.toContainText('Aarav');
});

test('a line that switches to its second address closes the screen, and only IT opens it again', async ({ browser }) => {
  test.skip(!!process.env['BASE_URL'], 'On a deployed site only Cloudflare can say where a request comes from.');
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await openStudent(priya, 'Aarav Sharma');
  const from = (ip?: string) => office.context.setExtraHTTPHeaders(ip ? { 'cf-connecting-ip': ip } : {});

  await test.step('in the middle of work', async () => {
    await from('2001:db8:1:2::7');
    // A refresh in the background may be refused first. Then the screen is closed before the click.
    await priya.getByRole('link', { name: 'Pipeline' }).click({ timeout: 2_000 }).catch(() => undefined);
    await expect(priya.getByRole('heading', { name: 'Not an office network' })).toBeVisible();
    await expect(priya.getByText(/2001:db8:1:2:•/)).toBeVisible();
    await expect(priya.locator('body')).not.toContainText('Aarav');
    // Priya can't approve it. The whole line has moved, so IT's page closed too, and only that one has the button.
    await expect(priya.getByRole('button', { name: 'Approve this connection too' })).toHaveCount(0);
    await office.it.getByRole('button', { name: 'Refuse' }).or(office.it.getByRole('link', { name: 'Security' })).first().click({ timeout: 3_000 }).catch(() => undefined);
    await priya.getByRole('button', { name: 'Open the IT approver’s page' }).click();
    await office.it.getByRole('button', { name: /^Approve this connection/ }).click();
    await expect(office.it.getByRole('link', { name: 'Security' })).toBeVisible();
    // Back where they were, without signing in again.
    await priya.getByRole('button', { name: 'Check again' }).click();
    await expect(priya.getByRole('heading', { level: 1, name: /Pipeline|Aarav Sharma/ })).toBeVisible();
    await from();
    await priya.getByRole('link', { name: 'Today' }).click();
    await openStudent(priya, 'Aarav Sharma');
  });

  await test.step('in the middle of signing in', async () => {
    const page = await office.context.newPage();
    await page.goto(office.door);
    await expect(page.getByRole('button', { name: /Arjun Rao/ })).toBeVisible();
    await from('198.51.100.9');
    await page.getByRole('button', { name: /Arjun Rao/ }).click();
    await expect(page.getByRole('heading', { name: 'This is not an office network' })).toBeVisible();
    await expect(page.getByText('198.51.100.•').first()).toBeVisible();
    // This time only that one computer moved. IT sees the address that was refused, and says that it is the office's.
    await from();
    // The made-up address holds for every page of this browser, so IT's page may have closed as well.
    await office.it.reload();
    await office.it.getByRole('link', { name: 'Access' }).click();
    await office.it.getByRole('button', { name: 'Approve this connection' }).click();
    await office.it.getByRole('dialog').getByLabel('Name').fill('Second line');
    await office.it.getByRole('dialog').getByRole('button', { name: 'Approve network' }).click();
    await expect(office.it.getByText('Second line')).toBeVisible();
    await from('198.51.100.9');
    await signInWithCode(page, 'Arjun Rao');
  });
  office.quiet(/403 /);
});
