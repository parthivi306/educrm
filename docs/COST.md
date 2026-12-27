# Cost per counsellor seat, per month

**₹0 for up to 17 counsellors. ₹5.07 per seat at 100 counsellors, ₹2.74 at 200.**

One fixed Cloudflare bill pays for everything the product runs on: servers, database, live updates, web chat, and voice and video calls in the browser. The whole office shares that bill.

| Counsellor seats | 5 | 10 | 17 | 25 | 50 | 100 | 200 |
|---|--:|--:|--:|--:|--:|--:|--:|
| Cloudflare plan | Free | Free | Free | $5 | $5 | $5 | $5 |
| Bill for the whole office | ₹0 | ₹0 | ₹0 | ₹465 | ₹479 | ₹507 | ₹549 |
| **Cost per seat** | **₹0** | **₹0** | **₹0** | **₹18.60** | **₹9.58** | **₹5.07** | **₹2.74** |

Prices are from 27 December 2026, before GST, at ₹93.01 to the dollar. [cost-per-user.xlsx](cost-per-user.xlsx) has every formula, and a yellow cell where you can type your own office size.

**Not included:** WhatsApp, SMS, email and phone-line (Exotel) charges, which those companies bill per message or minute. WhatsApp, SMS and phone calls are simulated in this submission. Their cost will be added when TAWG opens those accounts.

## What "busy" means

These are our assumptions, not TAWG's figures. One counsellor, one day:

- 40 calls of 4 minutes
- 25 WhatsApp messages, 2 SMS, 5 emails and 8 chat messages sent, and 40 received
- 60 records opened, 8 new enquiries, 4 programme comparisons, 2 applications shared
- 26 working days a month, one team lead for every 10 counsellors and one manager, with their overviews open all day

## Measured, not estimated

A test drives a real browser through each action and reads the server's own counters before and after. It fails if an action gets dearer than its budget.

| One action | Rows written | Rows read | Requests |
|---|--:|--:|--:|
| Sign in | 19 | 388 | 11 |
| Open a student | 2 | 108 | 1 |
| Send a WhatsApp message, until it is delivered | 33 | 383 | 4 |
| Phone call, with outcome and next step | 49 | 883 | 14 |
| Receive a message | 11 | 266 | 5 |
| Send a comparison, and the student picks one | 18 | 625 | 10 |
| Ask for consent, get it, share with a university | 26 | 934 | 13 |
| New enquiry, offered and accepted | 46 | 403 | 9 |
| 20 seconds with the screen open and nothing happening | 0 | 9 | 0 |

That makes 4,461 rows written, 191,150 rows read and 1,239 requests for one counsellor's day. The free plan allows 100,000, 5 million and 100,000 a day. We stop counting on it at 80%, which is reached at 17 counsellors.

The bill does not grow with the years. A second test fills one office with 24,000 students and sets a budget for each screen. Any query that walks a whole growing table fails the test run.

```
npm run test:e2e -- --no-deps      # the table above
npm run test:api -- scale     # one office after a busy year
```

## Where the savings come from

- **Nothing runs when nobody works.** Each office is one small database that sleeps between events. Open screens keep their connection while it sleeps, so they hear about a change instead of asking every few seconds.
- **Only the indexes a screen really uses.** Every index is one more row to write. Removing the spare ones, and saving each step once, brought a sent message from 45 rows down to 33.
- **No separate services to rent.** Live updates, the job queue, the database and the web server are one program on one plan.
- **No paid AI.** Reading "kal shaam 5 baje" out of a message is done by fixed rules, so a suggestion costs nothing.

## Good to know

- **A free limit is hard.** Once it is reached, Cloudflare refuses new work until 05:30 IST. An office should change to the $5 plan at about 17 counsellors, before that can happen. It is a setting in the account, and no data moves.
- **Also not included:** phones, computers, internet, staff, GST and an optional domain name.
- One row of every sent message is written by the simulator. A real provider does not need it.

## Where the prices come from

Cloudflare: [database and live connections](https://developers.cloudflare.com/durable-objects/platform/pricing/), [requests](https://developers.cloudflare.com/workers/platform/pricing/). Exchange rate: [PTI, 24 December 2026](https://www.theweek.in/wire-updates/business/2026/12/24/rupee-falls-22-paise-to-close-at-93-01-against-us-dollar.html).
