import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { Office, openStudent } from './office.ts';

/** `lists` counts how often the counsellor's list was read again. Its cost grows with the students in it, so the cost sheet needs it apart. */
interface Reading { rowsWritten: number; rowsRead: number; requests: number; lists: number }

/**
 * What everyday work costs, measured through the real screens: every refresh they trigger is counted.
 * The cost sheet uses these figures. A change that makes an action dearer fails here.
 * Two updates that arrive close together are read at once. On a busy computer they drift apart, so the budgets leave room for
 * a few more requests, and for the two rows that reading the list again writes.
 */
test('everyday work stays inside its budget of database rows and requests', async ({ browser }) => {
  const office = await Office.open(browser);
  const priya = await office.signIn('Priya Nair');
  await expect(priya.getByText('Planned for today')).toBeVisible();

  const read = async (): Promise<Reading> => {
    await priya.waitForTimeout(2_300); // Screens settle, and the guide's own figures go stale.
    const requests = office.sent.length;
    const lists = office.sent.filter((r) => r.endsWith('/api/staff/today')).length;
    const [answer] = await Promise.all([priya.waitForResponse(/\/api\/demo\/tools$/), priya.getByRole('button', { name: 'Guide', exact: true }).click()]);
    const tools = await answer.json();
    await priya.getByRole('button', { name: 'Close the guide' }).click();
    return { rowsWritten: tools.rowsWritten, rowsRead: tools.rowsRead, requests, lists };
  };
  let before = await read();
  const again = await read();
  // Reading the counter costs something too, so that is taken off every figure.
  const own: Reading = { rowsWritten: again.rowsWritten - before.rowsWritten, rowsRead: again.rowsRead - before.rowsRead, requests: again.requests - before.requests, lists: 0 };
  before = again;
  const costs: Record<string, Reading> = {};
  const measure = async (name: string, budget: { rowsWritten: number; requests: number }, work: () => Promise<unknown>) => {
    await test.step(name, async () => {
      await work();
      const after = await read();
      // Left alone, the workspace is unloaded from memory and its counters start again from nothing.
      const since = (key: 'rowsWritten' | 'rowsRead') => Math.max(0, after[key] - (after[key] < before[key] ? 0 : before[key]) - own[key]);
      const cost = { rowsWritten: since('rowsWritten'), rowsRead: since('rowsRead'), requests: after.requests - before.requests - own.requests, lists: after.lists - before.lists };
      before = after;
      costs[name] = cost;
      if (process.env['SHOW_REQUESTS']) console.log(name, office.sent.slice(-(cost.requests + 1), -1));
      expect.soft(cost.rowsWritten, `${name}: rows written`).toBeLessThanOrEqual(budget.rowsWritten);
      expect.soft(cost.requests, `${name}: requests`).toBeLessThanOrEqual(budget.requests);
    });
  };
  const write = async (page: Page, text: string) => {
    await page.getByPlaceholder(/Write to/).fill(text);
    await page.getByPlaceholder(/Write to/).press('Enter');
    await expect(page.getByRole('region', { name: /timeline/ }).getByText(text)).toBeVisible();
  };

  await measure('Sign in', { rowsWritten: 22, requests: 14 }, async () => {
    const neha = await office.signIn('Neha Kapoor');
    await expect(neha.getByRole('heading', { level: 1 })).toBeVisible();
    await neha.close(); // Or her screen would add its own refreshes to everything below.
  });
  await measure('Open a student', { rowsWritten: 3, requests: 3 }, () => openStudent(priya, 'Aarav Sharma'));
  await measure('Send a WhatsApp message', { rowsWritten: 38, requests: 9 }, async () => {
    await priya.getByRole('radio', { name: 'WhatsApp' }).click();
    await write(priya, 'Haan Aarav, fees do hisson mein de sakte hain.');
    await expect(priya.getByText('Delivered').last()).toBeVisible();
  });
  await measure('A phone call, with what was agreed', { rowsWritten: 58, requests: 22 }, async () => {
    await priya.getByRole('button', { name: 'Call Aarav' }).click();
    await priya.getByRole('menuitem', { name: /Phone call/ }).click();
    const card = priya.getByRole('region', { name: 'Call with Aarav Sharma' });
    await card.getByRole('button', { name: 'Pick up as Aarav' }).click();
    await expect(card.getByText(/^0:0[1-9]$/)).toBeVisible();
    await card.getByRole('button', { name: 'End call' }).click();
    await card.getByRole('button', { name: 'Record outcome' }).click();
    const dialog = priya.getByRole('dialog');
    await dialog.getByLabel('In a few words').fill('Father will join tomorrow. Wants the fee in two parts.');
    await dialog.getByRole('button', { name: /Tomorrow/ }).first().click();
    await dialog.getByRole('button', { name: /^Save/ }).click();
    await expect(dialog).toBeHidden();
  });
  const aarav = await office.privatePage(priya);
  before = await read();
  await measure('Receive a message', { rowsWritten: 14, requests: 9 }, async () => {
    await aarav.getByRole('textbox').fill('Theek hai, kal baat karte hain.');
    await aarav.getByRole('textbox').press('Control+Enter');
    await aarav.locator('form button[type=submit]').click().catch(() => undefined);
    await expect(priya.getByRole('region', { name: /timeline/ }).getByText('Theek hai, kal baat karte hain.')).toBeVisible();
  });
  await measure('Compare programmes, and the student picks one', { rowsWritten: 23, requests: 15 }, async () => {
    await priya.getByRole('button', { name: 'Compare and add' }).click();
    const dialog = priya.getByRole('dialog');
    const boxes = dialog.getByRole('checkbox');
    await boxes.nth(1).check();
    await boxes.nth(2).check();
    await dialog.getByRole('button', { name: /^Send/ }).click();
    await expect(dialog).toBeHidden();
    await aarav.getByRole('article').last().getByRole('button').click();
    await expect(priya.getByText("Aarav's choice")).toBeVisible();
  });
  await measure('Ask, agree and share with a university', { rowsWritten: 31, requests: 21 }, async () => {
    await priya.getByRole('button', { name: 'Ask to share' }).last().click();
    await priya.getByRole('button', { name: 'Ask Aarav' }).click();
    await aarav.getByRole('button', { name: /Yes, share|हाँ, भेजें/ }).click();
    await priya.getByRole('button', { name: 'Share now' }).click();
    await expect(priya.getByText(/Received by a test inbox/)).toBeVisible();
  });
  await measure('A new enquiry, offered and accepted', { rowsWritten: 52, requests: 16 }, async () => {
    const form = await office.phone();
    await form.goto(`${office.studentOrigin}/e/${office.id}`);
    await form.getByRole('button', { name: 'Fill it in for me' }).click();
    await form.getByRole('radio', { name: 'हिंदी' }).check({ force: true });
    await form.getByRole('checkbox').first().check();
    await form.getByRole('button', { name: 'Ask for help' }).click();
    await form.waitForURL(/\/c\//);
    await form.close();
    await priya.getByRole('region', { name: 'New for you' }).getByRole('button').first().click();
    await priya.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(priya.getByPlaceholder(/Write to/)).toBeVisible();
  });
  await measure('Twenty seconds with the screen open and nothing happening', { rowsWritten: 0, requests: 0 }, () => priya.waitForTimeout(20_000));

  // The figures behind docs/cost-per-user.xlsx. SAVE_COSTS=1 replaces them.
  if (process.env['SAVE_COSTS']) writeFileSync('docs/measured-cost.json', `${JSON.stringify(costs, null, 2)}\n`);
  console.table(costs);
  office.quiet();
});
