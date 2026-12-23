# WorkOS AuthKit for Blood

[Blood](https://github.com/anomalyco/blood) has HTTP. Here's how to add hosted sign-in, sign-up, session refresh and logout with [WorkOS AuthKit](https://authkit.com), using the HTTP client that ships with Blood.

**Your agent can run the entire demo without a WorkOS account, a personal email address or a manual signup.** It provisions a temporary environment, signs up a test user in Chromium and gets the verification code from the WorkOS API.

> **Demo only.** Blood is pre-alpha. Its TLS and cryptography are unaudited, and this demo doesn't verify JWT signatures. Use disposable test accounts. This is a personal project.

## Give your agent a prompt

**Try the demo**

```text
Run https://github.com/amandamartin-dev/blood-authkit in a fresh checkout.
Follow skills/blood-authkit/SKILL.md in that checkout. Use the temporary
environment and run ./setup.sh --verify. Report which checks passed.
```

**Add login to an existing Blood app**

```text
Add WorkOS AuthKit to this Blood app using the skill at
https://github.com/amandamartin-dev/blood-authkit/blob/main/skills/blood-authkit/SKILL.md
Preserve my routes and UI. Use a temporary environment for testing.
Verify a protected route, refresh and logout. Tell me what you tested.
```

![A blood bag drains, refills and stamps the donor card after a successful refresh](notes/media/refresh.svg)

The bag tracks the access token's lifetime. Click **Refresh now** to refill it and stamp the donor card immediately. The animation above speeds up time. See the [home page](notes/media/home.jpg) and [original dashboard](notes/media/dashboard.jpg).

## Run the demo

From a clean Git checkout on macOS or Linux with Node.js 22+, npm and Blood 0.0.19, run the [agent instructions](skills/blood-authkit/SKILL.md) or choose a command.

| Command | Result |
| --- | --- |
| `./setup.sh --verify` | Checks the app, installs Playwright and Chromium, provisions a sandbox, runs hosted signup, verification, refresh and logout, then stops the server. |
| `./setup.sh --run` | Configures the demo and serves it at [localhost:8000](http://localhost:8000) for an interactive visit. |
| `./setup.sh --full` | Also checks natural expiry and revocation. Allow about six minutes. |
| `./setup.sh --check` | Fetches Blood dependencies, checks the app and runs the Blood tests without contacting WorkOS. |
| `node --test scripts/*.test.mjs` | Exercises setup and dashboard behavior locally with simulated responses. |

Every live verification creates a new disposable user. Reruns reuse the temporary environment in the ignored, private `.env`. A separate interactive visit starts a new browser session. The test never exports its cookies.

Setup leaves an existing user-managed `.env` alone. For an explicitly chosen sandbox with both localhost URIs already registered, use `./setup.sh --existing --run`. The browser tests use only the temporary environment. See [setup and troubleshooting](skills/blood-authkit/SKILL.md#troubleshooting).

## How it works

1. `GET /login` or `GET /register` sets a short-lived state cookie and redirects to hosted AuthKit.
2. `GET /callback` checks state, trades the code for tokens and gives the browser a random, HTTP-only session ID.
3. `GET /dashboard` calls `require_session()`. The server keeps claims and the refresh token in memory and discards the raw access token. Restarting clears local sessions.
4. Expiry and `POST /refresh` use the same exchange. A terminal `400 invalid_grant` clears the session. Temporary failures get bounded retries. If refresh still fails, the route returns 503 and keeps the session for a later attempt.
5. `POST /logout` clears the local session and redirects through AuthKit to the configured sign-out URI.

Start with [routes and cookies](app.blood), [WorkOS requests](workos.blood) and [session storage](sessions.blood). The [pages](pages.blood) own the graphics. The [browser test](e2e/e2e.cjs) and [friction log](notes/FRICTION_LOG.md) show the verification flow and setup details.

## What AuthKit adds

| Capability | Setup |
| --- | --- |
| Email and password | Covered by the browser test |
| Magic Auth, social login, SSO, passkeys and MFA | Configure the methods you want in WorkOS |
| Organizations, Directory Sync and RBAC | Add application logic for membership, provisioning and permissions |

[AuthKit docs](https://workos.com/docs/authkit) · [Session resilience](https://workos.com/docs/authkit/session-resilience) · [API reference](https://workos.com/docs/reference/authkit)

This demo shares the Laravel starter kit's environment variable names with chan's [Go](https://github.com/chantastic/laravel-go-authkit) and [Rust](https://github.com/chantastic/laravel-rust-authkit) demos.

[MIT](LICENSE)
