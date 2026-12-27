# Security note

**Student data opens only in a browser that IT approved, on the office network, for the person assigned to it. A password alone opens nothing.**

Every staff request passes the same gate. The data and its log entry are one transaction: if the entry can't be written, the data isn't shown.

| Someone… | What happens |
|---|---|
| has the right password, on another phone or laptop | Access denied: only IT can approve that browser. The manager gets an alert. |
| steals a session cookie | Refused. Each request must be signed with the browser's own key, which it never hands out. |
| copies a request, or changes one | Refused. A signature covers session, address, content and time. It works once. |
| takes an approved laptop home | Refused on the next request. That connection isn't an approved office network. |
| leaves the company, or loses a laptop | The manager, the lead or IT stops the access, and every open screen clears. |
| gets an account they shouldn't have | IT only prepares accounts. A manager or team lead must say yes. IT never learns a password and can't open a student's record. |
| steals the key of the website's enquiry form | That key can only add an enquiry. It reads nothing, and IT can switch it off. |
| opens another counsellor's student, or another role's page | Refused, logged and reported. |
| wants a phone number or an email address | No role can see one. Screens show it masked, and a number typed into a message or a note is refused. |
| wants the whole list | Nobody can export. Trying it, or opening more than 40 records in 5 minutes, is refused and reported. |
| walks away from the desk | It warns, then signs out after 15 minutes with nobody at the keyboard. |
| changes the log in the database | Every entry is sealed to the one before it with a secret key, so "Check the log" finds the change. |
| withdraws consent while a message is waiting | The message is stopped at the moment of sending. The number isn't even read. |
| tries any of this | The manager and IT see who tried what, when and from which browser. One click removes that browser or signs the person out everywhere. |

**How it is stored.** Each office has its own database. Phone numbers and email addresses are encrypted (AES-256-GCM) with a key kept outside it, and only the message gateway opens one, for the moment of sending. Passwords are hashed with scrypt and always need a second step: a passkey, or a one-time code from IT. Students use a separate address, and their link works once, for 30 minutes. Pages run no foreign scripts (CSP), and provider callbacks are signed.

**Built around the DPDP Act.** Consent is asked per channel and per university, and saved with its wording, version and time. A student withdraws it with one tap, or deletes everything about them. A university gets only the fields it needs. Backups keep a copy for up to 30 days. The full rules start on 13 May 2027, and a lawyer must confirm compliance before real use.

**Check it yourself.** In a test workspace, sign in as Priya, open Guide and choose "Try to break in": eight real attacks on the real server. `npm test` calls every route as every role.

## What this can't do

- It can't stop a photo of a screen. But the viewer's name and the time lie faintly across it, and every view is logged.
- It doesn't catch a number spelled out in words or split over several messages.
- The key can't be exported, but it doesn't prove which computer it is on. Somebody in full control of an approved computer, inside the office, can use that browser.
- Until an office has its first manager, IT opens accounts alone, and each one raises an alert.
- "Office network" means the office's public internet address. If the provider shares it with other customers, this one check is weaker. The browser key still holds.
- Whoever controls the company's Cloudflare account controls the program and its keys. That account needs two-step sign-in and very few owners.
- Names and messages are encrypted by Cloudflare, not with our own key, and we can't promise that they are stored in India.
- In a test workspace, the computer that opens it also gets IT's key, so one person can play both sides. An office has no such route.

## Next step: hardware-backed laptops (planned, not built)

- **Today:** each office browser has a key that JavaScript can't export, plus a passkey (fingerprint or PIN) or a one-time code from IT, IT's approval and the office network check.
- **The gap:** Chrome stores that key, and nothing proves it is in a security chip. An expert who copies the Chrome folder could copy it. A new sign-in and the office network still stand in the way, but a passkey that syncs between devices makes this weaker.
- **Planned step 1, chip proof:** at registration, ask for WebAuthn attestation and accept only keys the laptop's security chip proves it holds (TPM on Windows). Macs need company device management for equivalent proof.
- **Planned step 2, company certificate (mTLS):** IT installs a certificate on each office laptop, its key in the chip where supported. Cloudflare checks it before a request reaches our app.
- **Why not now:** both need IT to set up each laptop, so judges could not simply open our link.
