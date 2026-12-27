# EduCRM

**A counselling CRM where student data opens only in approved office browsers, and every channel lands on one timeline.**

Built for TAWG Creatology's problem in the NOVA '26 AI Hackathon, IIM Bangalore.

### ▶ Try it now: [educrm.educrm.workers.dev](https://educrm.educrm.workers.dev)

Choose a role. No sign-up and nothing to install: you get a test office of your own with made-up people.

![A counsellor's screen: today's students on the left, one student's timeline with all seven channels in the middle, and "Aarav at a glance" with the next step on the right](docs/images/record.jpg)

[Security note](docs/SECURITY.md) ([PDF](docs/security-note.pdf)) · [Cost per seat](docs/COST.md) ([Excel](docs/cost-per-user.xlsx)) · [Architecture](#architecture) · [Why these technologies](#why-these-technologies)

## Run it yourself

You need Node 22 or newer, and Chrome, Edge or Firefox. No account, key or database to install.

```
npm install
npm start
```

On Windows, use the Command Prompt if PowerShell says that running scripts is disabled.

Open http://localhost:8787 and choose a role, or press **Open a test workspace**. You get an office of your own with made-up people. It deletes itself after 24 hours. If port 8787 is taken, the app uses the next free one and prints the address.

## See it in five minutes

You play everybody. The strip at the top switches between counsellor, team lead, manager, IT approver and student, each in a tab of its own. Every role also has its own list under **Guide**. The shortest tour:

1. Choose **Counsellor**. Access is denied, because IT doesn't know this browser yet. Press **Open the IT approver's page**, press **Approve** and paste the number. The first tab opens by itself, and you are Priya.
2. Open Aarav: calls, WhatsApp, SMS, email, chat, video and a walk-in sit on one line. **Aarav at a glance** sums up what was recorded, and each underlined fact leads to where it came from.
3. He wrote "Kal shaam 5 baje call karna". Press **Add 5:00 pm**. Another step is planned already, so you see both and decide.
4. Press **Call**, **Voice call in the browser**. Aarav's page opens in a second window and rings. Answer it, then chat, and send him a comparison. He taps "I want this one" and it joins his applications.
5. Switch to **Team lead**. **Enquiries** says who got each new student and why, **Pipeline** shows the whole team by stage.
6. Switch to **Manager**. Under **People**, a new counsellor's account waits for your yes. Approve or refuse it. Stop Priya's access, and her screen closes at once. Give it back before you go on.
7. Back as Priya, schedule a WhatsApp message. As Aarav, switch WhatsApp off. Move the office clock on: the message is stopped and his number is never read.
8. **Guide**, **Try to break in**: eight real attacks on the real server, all refused. The manager sees the alerts under **Security**.
9. Open the same workspace in another browser. The right password gets you nothing: that browser is refused too, until IT approves it by its number.
10. To finish, open **My choices** on Aarav's page and press **Delete my details**. His record closes on Priya's screen at once, and the log keeps only that it happened.

The computer that opens a test workspace also gets the IT approver's own key, so that one person can play both sides. No other browser gets it, and a real office has nothing like it.

<p>
  <a href="docs/images/pipeline.jpg"><img src="docs/images/pipeline.jpg" height="150" alt="The team lead's pipeline: five columns from New to Enrolled, with whoever waits longest on top"></a>
  <a href="docs/images/enquiries.jpg"><img src="docs/images/enquiries.jpg" height="150" alt="New enquiries: where each came from, who got it and why, and how soon it was answered"></a>
  <a href="docs/images/student.jpg"><img src="docs/images/student.jpg" height="150" alt="The student's private page in Hindi, with four questions ready to send"></a>
  <br>
  <a href="docs/images/people.jpg"><img src="docs/images/people.jpg" height="150" alt="The manager's list of people: one account waits for a yes, and anybody can be stopped"></a>
  <a href="docs/images/business.jpg"><img src="docs/images/business.jpg" height="150" alt="The manager's figures: how far students get and why they leave, without a name"></a>
  <a href="docs/images/security.jpg"><img src="docs/images/security.jpg" height="150" alt="The activity log: who did what and from which network, with students as references"></a>
</p>

*Top: the team lead's pipeline and new enquiries, and the student's private page in Hindi. Below: the manager's list of people, the figures without names, and the activity log.*

## What was asked, and where it is

| The brief | In the product |
|---|---|
| Only office devices on the office network | Each browser signs every request with a key that can't be copied out, and must be on an approved network. Anything else sees an access-denied page, and IT and the manager get an alert. Only IT approves a browser. |
| Contacts masked, export blocked, every view logged | No role can see a number or export a list. Security shows every view, in a log that can't be changed unnoticed. Screens with students faintly show who is signed in and when. |
| One CRM for calls, WhatsApp, SMS, email, chat, video and walk-ins | One timeline per student, and one gateway for everything that goes out or comes in. "At a glance" sums up the student from recorded facts only, so that a colleague can take over. |
| Lead capture and allocation | Our enquiry form, the form already on the office's own website, a front-desk form, and first messages from unknown numbers. Each lead is offered to one counsellor by language, course and room, and moves on after five minutes. Under Enquiries the team lead reads who got each one, why, and how fast. |
| Counselling pipeline | A board from New, Contacted, Counselled and Applying to Enrolled. Nobody drags a card: a stage changes only on evidence, such as a real reply. |
| Role-based views | Counsellors see their own students, leads their team, managers only counts and references, IT only browsers and accounts. One table decides on the server, and People shows it. |
| Who may work here | IT prepares an account and can't open it. A manager, or for a counsellor the team lead, says yes or no. Any of them can stop somebody at once. |

## Run it as a real office

```
npm run office                 # on this computer
npm run deploy -- --office     # online, separate from the test site
```

An office starts with an empty database and a setup code that works once. Whoever uses it becomes the first IT approver and adds the others. Once there is a manager, an account that IT adds stays shut until a manager or the team lead says yes. IT never learns a password: each person chooses their own with a start code.

- **Nothing is simulated in an office.** A channel without a provider account is off, so "Delivered" always means delivered.
- **The office's own website form can feed it.** IT creates a key under Access, Website forms. That key can add an enquiry and read nothing.
- **Somebody leaves:** the manager, the team lead or IT stops their access, every open screen clears, and the team lead shares out all their students in one step.
- **An office line can have two addresses,** IPv4 and IPv6. IT approves both under Access. Otherwise people are refused whenever the provider switches from one to the other.

## What is real and what is simulated

The app labels every message and call with the same words.

| | On our live site | With a provider account |
|---|---|---|
| Web chat, walk-ins, student page | Real | Real |
| Sign-in, permissions, log, allocation, scheduling | Real | Real |
| Voice and video in the browser | Real. The two browsers connect directly, and both sides are told so | A free Cloudflare relay key hides both addresses. An office always needs one |
| Email | Real through Resend, but only to inboxes that agreed to be tested. Simulated for everyone else | Resend with the office's own domain reaches every student |
| WhatsApp and SMS | Simulated | Twilio is connected in the code. No account yet |
| Phone calls | Simulated | Exotel is connected in the code: it rings the office phone, then the student, and both see only the office's number. No paid line yet |

Email has been sent for real from the live site. The connections to Twilio and Exotel follow the providers' documentation and are tested against stand-ins. They haven't run with live accounts, so no WhatsApp message, SMS or phone call has left EduCRM yet. On your own computer, without any keys, email is simulated too.

Simulated messages leave through the same gateway and come back through the same signed callback as real ones. Suggestions such as "call tomorrow at 5" come from fixed rules, not from an AI model, and the screen says so.

## Architecture

![Architecture: staff browsers and student phones reach two web addresses; behind them each office has one database with a gate, a permission check and one gateway to seven channels](docs/architecture.svg)

- **The check, the data and the log entry are one transaction.** Nothing can change between "may this person see it" and the answer, and nothing is shown without a log entry.
- **The gateway decides at the moment of sending.** Consent, ownership and the contact itself are checked again then, not only when somebody pressed Send.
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
npm run test:firefox # the same journeys in Firefox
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

A free Cloudflare account is enough. The first run creates `.prod.vars` with a new random key. Keep a copy: without that key, saved contacts can't be read. Optional keys for the call relay, email, WhatsApp, SMS and phone calls go into the same file, and [.prod.vars.example](.prod.vars.example) explains each one. Git ignores your copy.

## Where things are

```
src/shared     rules used by both sides: permissions, stages, office hours, number masking
src/worker     server: access (the gate), domain (the work), gateway (all channels), routes
src/staff      staff app
src/student    student page, enquiry form, front-desk form
src/ui         design system
tests          unit, api and office (Workers runtime), e2e (Chrome and Firefox)
scripts        setup, deploy, live check
```

The sample data is in [src/worker/seed.ts](src/worker/seed.ts). All people, universities and fees in it are made up, and no sample number is a real mobile number.

## Not in this version

- Real phone calls. The gateway has a place for a provider, but none is connected.
- WhatsApp from a business's own number. That needs Meta's approval of the business.
- Call recording, and importing leads from a file.
- A restore button. Cloudflare can take an office's database back to any minute of the last 30 days, but for now only a developer can do it.
- A sealed copy for legal retention. When students delete their details, it happens at once. From 13 May 2027 India's data protection rules (rule 8(3)) ask companies to keep some data and logs for a year, so a lawyer should first decide what that means for a deletion.
- A guarantee that data is stored in India. The [security note](docs/SECURITY.md) lists this and the other limits.

Fonts: Anek Latin and Anek Devanagari (SIL Open Font License). Icons: Phosphor (MIT).
