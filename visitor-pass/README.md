# IDEN Visitor Pass

Let a visitor try IDEN in under a minute, without anyone typing a 24-character password.

1. An **administrator** signs in to visitor pass through IDEN and presses **Create a visitor**.
2. Visitor pass creates the account **with the administrator's own access token**, then shows a QR
   code and a short password, such as `maple-otter-42`, on the screen.
3. The **visitor** scans the code. Their phone opens IDEN's sign-in page with their email already
   filled in, and they type the password.
4. They land in the **IDEN console**, signed in as themselves.

Visitor accounts join one group and are **deactivated after midnight**.

## Why it is built this way

| | |
|---|---|
| **No standing credential** | Visitor pass holds no admin token of its own. It acts only with the token of an administrator who signed in, so nobody can create users while no administrator is signed in, and every visitor is attributed to a named administrator in IDEN's audit log. |
| **Least privilege** | The administrator's sign-in asks only for `admin:users:read`, `admin:users:write` and `admin:groups:read`. IDEN grants what the client allows *and* the person holds, so anyone else is turned away at the callback with nothing kept. |
| **Visitors stay harmless** | They join a group with no roles. IDEN's delegation rule backs this up: even an administrator's token cannot give an account more than that token holds. |
| **The QR code is not a credential** | It carries only the visitor's email. A photo of the screen gives nothing without the password. |
| **Passwords are shown once** | The password is held only in this server's memory, cleared on **Done** or after 15 minutes, and never sent to the browser in a cacheable response. |
| **Fresh sign-in, every time** | Both sign-ins send `prompt=login`. A shared booth or a borrowed phone that still holds someone else's IDEN session cannot skip the password. |
| **Single sign-out** | When the administrator's IDEN session ends anywhere (signing out of the console, a password change, deactivation), IDEN tells visitor pass by back-channel logout. The booth signs them out and takes any password off the screen. Signing out of visitor pass ends the IDEN session too. |
| **Nothing kept from the visitor** | Their sign-in only proves the password and leaves an IDEN session in their browser. Visitor pass discards the tokens from it, and the console's own sign-in finds that session. |

### Why not a QR code straight to the console?

The console starts its own sign-in and does not pass a `login_hint` on, so a link to it cannot
fill in the visitor's email. Visitor pass starts an ordinary sign-in with the hint instead, then
sends the visitor to the console once IDEN has signed them in. No change to IDEN is needed.

### End of day

Each visitor's username carries the day it was made for: `visitor-20261115-k7f3`. Any active visitor
account from an earlier day, in `VISITOR_TIMEZONE`, is deactivated:

- when an administrator signs in
- on every page load
- every five minutes while any administrator is signed in

The administrator's refresh token is held in memory for up to 12 hours, so a booth left signed in
retires yesterday's visitors after midnight by itself. **With no administrator signed in, nothing
runs.** The next administrator to sign in finishes the job. **Deactivate all visitors now** does it
immediately, today's included.

Accounts are deactivated, not deleted: they stay in the audit log, and IDEN refuses their sign-in
and refresh.

## Run it

You need a running IDEN that both this server and the visitors' phones can reach.

### 1. Create the Visitors group

**Administration → Groups → Create group**. Name it `Visitors` (or set `VISITOR_GROUP`) and give it
**no roles**. Whatever roles it has, every visitor gets.

### 2. Register the client

**Administration → Clients → New**. `VISITOR_PASS_URL` is wherever visitor pass is reached. It must
be reachable from a phone, so in practice an HTTPS address.

| Field | Value |
|---|---|
| Client ID | `visitor-pass` |
| Type | **Confidential** |
| Grants | `authorization_code`, `refresh_token` |
| Redirect URI | `VISITOR_PASS_URL/callback` |
| Post-logout redirect URI | `VISITOR_PASS_URL/` |
| Back-channel logout URI | `VISITOR_PASS_URL/backchannel-logout`, so the booth hears when the administrator's IDEN session ends elsewhere. IDEN's server must be able to reach it |
| Skip consent | **On**, so a visitor goes straight from the password to the console |
| Scopes | `admin:users:read`, `admin:users:write`, `admin:groups:read` |

Copy the client secret. It is shown only once.

### 3. Configure and start

```bash
cp .env.example .env    # set IDEN_ISSUER, VISITOR_PASS_URL, VISITOR_PASS_CLIENT_SECRET, VISITOR_TIMEZONE
docker compose up --build -d
```

Next.js serves visitor pass on port **5300**, over plain HTTP. Put it behind your HTTPS reverse
proxy, then open `VISITOR_PASS_URL` on the booth screen.

### Locally, without Docker

```bash
pnpm install
pnpm dev
```

## Limits

- **One instance.** Sessions and the pass on screen live in this process's memory. A restart signs
  the administrator out. The visitor accounts live in IDEN and are unaffected.
- **Not passwordless.** The visitor still types a password. Signing someone in with no password at
  all would need IDEN to issue a session on their behalf, which only IDEN can do.
- **About 22 bits per password**: two words from 256, plus two digits. IDEN refuses an account
  after 8 wrong passwords in 15 minutes, so a day of guessing is at most 768 tries, about a
  1-in-7,700 chance against an account that lives one day. Do not reuse the generator for
  accounts that last.
