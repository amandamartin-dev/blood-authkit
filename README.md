# WorkOS AuthKit for Blood

[Blood](https://github.com/anomalyco/blood) has HTTP. Here's how to add hosted sign-in, sign-up, session refresh and logout with [WorkOS AuthKit](https://authkit.com), using the HTTP client that ships with Blood.

**Your agent can run the entire demo without a WorkOS account, a personal email address or a manual signup.** It provisions a temporary environment, signs up a test user in Chromium and gets the verification code from the WorkOS API.

## Before you run or adapt this demo

> [!IMPORTANT]
> **Local sandbox only.** Blood 0.0.19's [TLS implementation](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/http/README.md) and cryptography are pre-alpha and unaudited. Use disposable users and test credentials only. For production, use a supported AuthKit SDK on a production-ready backend.
>
> **Node.js 22+ is required at runtime.** Blood's [JWT package](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/jwt/README.md) lacks RS256 verification and signing key retrieval (JWKS). On every sign-in and refresh, Blood starts a Node.js process that uses `jose` to verify the token. This requires direct HTTPS access to WorkOS discovery and signing keys. If verification fails, stop and report the failure. Never fall back to decoding the token.
>
> **Revocation takes effect at the next refresh.** The server checks verified claims in memory on each protected request. A revoked session can retain access until its current token expires. Restarting the app clears all local sessions.

See the [integration notes](notes/FRICTION_LOG.md) for network requirements, issuer settings and failure handling.

## Give your agent a prompt

**Try the demo**

```text
Run https://github.com/amandamartin-dev/blood-authkit in a fresh checkout.
Read the README limits and skills/blood-authkit/SKILL.md in that checkout.
Run ./setup.sh --verify in a temporary environment. Keep PKCE and Node.js
token verification enabled. Report the checks that passed, any blockers
and the runtime and security limits.
```

**Experiment with login in a local Blood prototype**

```text
Add WorkOS AuthKit to this local, non-production Blood prototype using
https://github.com/amandamartin-dev/blood-authkit/blob/main/skills/blood-authkit/SKILL.md
Read the README limits at the same revision. Stop if the app handles real
data or is deployed. Use a temporary environment. Preserve my routes and
UI, PKCE and Node.js token verification. Test a protected route, refresh
and logout in my app. Report the results, blockers and security limits.
```

![A blood bag drains, refills and stamps the donor card after a successful refresh](notes/media/refresh.svg)

The bag tracks the access token's lifetime. Click **Refresh now** to refill it and stamp the donor card immediately. The animation above speeds up time. See the [home page](notes/media/home.jpg) and [dashboard after a refresh](notes/media/dashboard.jpg).

## Run the demo

From a clean Git checkout on macOS or Linux with Node.js 22+, npm and Blood 0.0.19, run the [agent instructions](skills/blood-authkit/SKILL.md) or choose a command.

| Command | Result |
| --- | --- |
| `./setup.sh --verify` | Checks the app, installs Playwright and Chromium, provisions a sandbox, runs hosted signup, verification, refresh and logout, then stops the server. |
| `./setup.sh --run` | Configures the demo and serves it at [localhost:8000](http://localhost:8000) for an interactive visit. |
| `./setup.sh --full` | Also checks natural expiry and revocation. Allow about six minutes. |
| `./setup.sh --check` | Fetches Blood dependencies, checks the app and runs the Blood tests without contacting WorkOS. |
| `npm ci --prefix scripts --ignore-scripts && node --test scripts/*.test.mjs` | Tests setup, dashboard behavior and token validation using local test keys. |

The run and browser commands install the pinned verifier automatically. Every live verification creates a new disposable user. Reruns reuse the temporary environment in the ignored, private `.env`. A separate interactive visit starts a new browser session. The test never exports its cookies.

Setup leaves an existing user-managed `.env` alone. For an explicitly chosen sandbox with both localhost URIs already registered, use `./setup.sh --existing --run`. The browser tests use only the temporary environment. See [setup and troubleshooting](skills/blood-authkit/SKILL.md#troubleshooting).

## How it works

1. `GET /login` or `GET /register` creates a random state and PKCE verifier, stores both in a ten-minute HttpOnly cookie and sends AuthKit the state and S256 challenge.
2. `GET /callback` checks state and exchanges the code with its verifier. Blood passes the access token to a [Node verifier](scripts/verify-token.mjs) through a private pipe. Only after verification does the browser receive a random HttpOnly session cookie.
3. `GET /dashboard` calls `require_session()`. The server checks the expiry of verified claims on each protected request. It keeps the claims and refresh token in memory and discards the access token. The home page hides expired identity data. Restarting clears local sessions.
4. Expiry and `POST /refresh` use the same exchange. Each new token must pass signature, issuer, client, lifetime and identity checks before the session changes. A terminal `400 invalid_grant` clears the session. Temporary failures get bounded retries. If refresh still fails, the route returns 503 and keeps the session for a later attempt.
5. `POST /logout` clears the local session and redirects through AuthKit to the configured sign-out URI.

Start with [routes and cookies](app.blood), [WorkOS requests](workos.blood) and [session storage](sessions.blood). The [pages](pages.blood) own the graphics. See the [browser test](e2e/e2e.cjs) for the verification flow and the [integration notes](notes/FRICTION_LOG.md) for common setup issues.

## What AuthKit adds

| Capability | Setup |
| --- | --- |
| Email and password | Covered by the browser test |
| Magic Auth, social login, SSO, passkeys and MFA | Configure the methods you want in WorkOS |
| Organizations, Directory Sync and RBAC | Add application logic for membership, provisioning and permissions |

[AuthKit docs](https://workos.com/docs/authkit) · [Session resilience](https://workos.com/docs/authkit/session-resilience) · [API reference](https://workos.com/docs/reference/authkit)

[MIT](LICENSE)
