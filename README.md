# EduCRM

**A counselling CRM where student data opens only in approved office browsers, and every channel lands on one timeline.**

Built for TAWG Creatology's problem in the NOVA '26 AI Hackathon, IIM Bangalore.

![A counsellor's screen: today's students on the left, one student's timeline in the middle, next step and applications on the right](docs/images/record.jpg)

[Security note](docs/SECURITY.md) · [Cost per seat](docs/COST.md) · [Architecture](#architecture) · [Why these technologies](#why-these-technologies)

## Run it

You need Node 22 or newer, and Chrome or Edge. No account, key or database to install.

```
npm install
npm start
```

Open http://localhost:8787 and press **Open a test workspace**. You get an office of your own with made-up people. It deletes itself after 24 hours.

## See it in five minutes

Every role has its own list under **Guide** in the app. The shortest tour:

1. **Sign in as Priya**, a counsellor, and open Aarav. Calls, WhatsApp, SMS, email, chat, video and a walk-in sit on one line.
2. He wrote "Kal shaam 5 baje call karna". Press **Add 5:00 pm** and it becomes the next step.
3. Open **Guide**, then **Be the student**, and put Aarav's page beside yours. Chat, call and send him a comparison. He taps "I want this one" and it joins his applications.
4. Schedule a WhatsApp message. As Aarav, switch WhatsApp off. Move the office clock on: the message is stopped and his number is never read.
5. **Guide**, **Try to break in**: eight real attacks on the real server, all refused. Sign in as Arjun, the manager, to see the alerts.
6. Open the same workspace in another browser. The right password gets you nothing until Rahul from IT approves that browser.

## What was asked, and where it is

| The brief | In the product |
|---|---|
| Only office devices on the office network | Each browser signs every request with a key that can't be copied out, and must be on an approved network. IT approves browsers under Access. |
| Contacts masked, export blocked, every view logged | No role can see a number or export a list. Security shows every view, in a log that can't be changed unnoticed. |
| One CRM for calls, WhatsApp, SMS, email, chat, video and walk-ins | One timeline per student, and one gateway for everything that goes out or comes in. |
| Lead capture and allocation | Web form, front-desk form, and first messages from unknown numbers. Each lead is offered to one counsellor by language, course and room, and moves on after five minutes. |
| Counselling pipeline | New, Contacted, Counselled, Applying, Enrolled. A stage changes only on evidence, such as a real reply. |
| Role-based views | Counsellors see their own students, leads their team, managers only counts and references, IT only browsers and accounts. |

## What is real and what is simulated

The app labels every message and call with the same words.

| | Without any keys | With free keys |
|---|---|---|
| Web chat, walk-ins, student page | Real | Real |
| Sign-in, permissions, log, allocation, scheduling | Real | Real |
| Voice and video in the browser | Real on your own computer, off on a published site | Real between any two networks, through a Cloudflare relay |
| Email | Simulated | Real through Resend, to inboxes you list |
| WhatsApp and SMS | Simulated | Real through a Twilio test account, to numbers you list |
| Phone calls | Simulated | Simulated. A business phone line in India needs a paid provider. |

Simulated messages leave through the same gateway and come back through the same signed callback as real ones. Suggestions such as "call tomorrow at 5" come from fixed rules, not from an AI model, and the screen says so.

## Architecture

![Architecture: staff browsers and student phones reach two web addresses; behind them each office has one database with a gate, a permission check and one gateway to seven channels](docs/architecture.svg)

- **The check, the data and the log entry are one transaction.** Nothing can change between "may this person see it" and the answer, and nothing is shown without a log entry.
- **The gateway decides at the moment of sending.** Consent, ownership and the office's hours are checked again then, not only when somebody pressed Send.
- **One office, one database.** Two offices can't see each other's data, because there is no query that could reach it.
- **Students have a separate web address.** That deployment has no staff routes at all.

## Why these technologies

| We use | Because | Instead of |
|---|---|---|
| **Cloudflare Durable Objects with SQLite** | Database, live updates and job queue in one service that sleeps when idle. ₹0 for up to 17 busy counsellors. | A server, Postgres, Redis and a socket service, each with a monthly bill |
| **One writer per office** | Two counsellors can never win the same student. No locks to get wrong. | Row locks across several servers |
| **TypeScript on both sides** | Permissions, number masking and office hours are written once and used by the page and the server, so they can't disagree. | Two languages and two copies of the rules |
| **A key inside the browser** (WebCrypto, checked with `jose`) | Turns an ordinary browser into a registered one, following an internet standard (RFC 9449). Nothing to install on laptops. | An agent or VPN on every computer |
| **Passkeys** (SimpleWebAuthn) | Fingerprint or PIN. Nothing to phish, and no SMS to pay for. | One-time passwords by SMS |
| **WebRTC with Cloudflare's relay** | Voice and video for ₹0 a minute, on the student's own page. | A paid video service |
| **React, Tailwind, Vite, Hono, zod** | Common, well documented, easy to hire for. | Something only its author can maintain |
| **Fixed rules for suggestions** | The same words always give the same answer, no student text leaves the office, ₹0. | A paid AI model |

## Tests

```
npm test             # rules and server, inside the same runtime as production
npm run test:e2e     # real Chrome: calls, consent, approvals, keyboard, accessibility
npm run typecheck
```

- Every route is called as every role, and must answer as the permission table says.
- One office with 24,000 students has a budget for each screen. A query that walks a whole table fails the tests.
- Every everyday action has a cost budget, measured in the browser.
- Every page is checked for accessibility at three sizes and in two languages.

## Put it online

```
npm run deploy       # signs you in to Cloudflare, then builds and publishes both addresses
npm run test:live    # checks the published site in a real browser
```

A free Cloudflare account is enough. The first run creates `.prod.vars` with a new random key. Keep a copy: without that key, saved contacts can't be read. Optional keys for the call relay, email, WhatsApp and SMS go into the same file, and [.prod.vars.example](.prod.vars.example) explains each one. Git ignores your copy.

## Where things are

```
src/shared     rules used by both sides: permissions, stages, office hours, number masking
src/worker     server: access (the gate), domain (the work), gateway (all channels), routes
src/staff      staff app
src/student    student page, enquiry form, front-desk form
src/ui         design system
tests          unit, api (Workers runtime) and e2e (Chrome)
scripts        setup, deploy, live check
```

The sample data is in [src/worker/seed.ts](src/worker/seed.ts). All people, universities and fees in it are made up, and no sample number is a real mobile number.

## Not in this version

- Real phone calls. The gateway has a place for a provider, but none is connected.
- WhatsApp from a business's own number. That needs Meta's approval of the business.
- Call recording, and importing leads from a file.
- A guarantee that data is stored in India. The [security note](docs/SECURITY.md) lists this and the other limits.

Fonts: Anek Latin and Anek Devanagari (SIL Open Font License). Icons: Phosphor (MIT).
