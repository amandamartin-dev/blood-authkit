# WorkOS AuthKit integration notes for Blood

Run `./setup.sh --verify` from a fresh checkout to test signup, verification, refresh and logout. The [agent guide](../skills/blood-authkit/SKILL.md) covers prerequisites and setup errors. These notes explain the choices in the demo and what to check if a step fails.

## Setup and redirects

- The [setup script](../scripts/setup.mjs) uses WorkOS CLI 0.24.0 to provision a temporary environment. It registers the callback `http://localhost:8000/callback` and default sign-out URI `http://localhost:8000` through the API. No app homepage URL is needed.
- If logout lands on the wrong page, check the default sign-out URI. In testing, an unregistered `return_to` sent the browser to the default without an error. See [AuthKit sessions](https://workos.com/docs/authkit/sessions#migrating-from-app-homepage-url).
- Run `./setup.sh --run` to start the app. The script reads the ignored `.env` as data and passes the settings to Blood. Avoid sourcing the file in a shell.
- Hosted sign-in can load even when the callback fails. The browser opens AuthKit, but the Blood process exchanges the code. Blood 0.0.19's HTTP client needs direct access to `api.workos.com` and does not use `HTTPS_PROXY`.

## Unattended email verification

In the temporary environment, an `@example.com` address redirected sign-in to the WorkOS dashboard. The [browser test](../e2e/e2e.cjs) uses a unique `.test` address instead. No email is delivered and the agent needs no inbox.

1. Poll `GET /events?events=email_verification.created` for the event matching the new address. It can take a few seconds to appear.
2. Read the verification ID from the event data. The events API response does not include the code.
3. Request `GET /user_management/email_verification/{id}` and submit the code on the hosted page. Keep the code and API key out of logs.

## Sign-in and token verification

The login and signup routes generate a new state and PKCE verifier for each attempt. A ten-minute HttpOnly cookie holds both values. The browser sends the state and S256 challenge to AuthKit. The callback checks state before sending the verifier with the one-time code.

Blood 0.0.19's JWT package lacks RS256 verification and signing key retrieval (JWKS). Node.js 22+ is required at runtime. The [Blood adapter](../verifier.blood) starts a short-lived [Node helper](../scripts/verify-token.mjs) for each sign-in and refresh. The helper receives the token through standard input and uses `jose` with WorkOS [OpenID discovery and signing keys](https://workos.com/docs/authkit/sessions). It trusts the default issuer published for the configured client. An environment with a custom issuer mode may fail verification. Use a fresh temporary environment for this demo.

The helper checks the RS256 signature, issuer, client ID and lifetime. Blood checks that the subject matches the signed-in user and that refresh preserves the session ID. A failed check, unavailable key service or missing verifier prevents the app from saving the new session. This adds a short process launch and network requests per exchange. Normal authenticated page views check expiry against the verified session in memory.

## Sessions and refresh

[The WorkOS client](../workos.blood) reads the user directly from the sign-in response. The server keeps the email, refresh token, selected claims and donor-card timestamps in memory. Restarting the process clears the sessions.

- **Refresh now** exercises the token exchange immediately. Use `./setup.sh --full` to also check natural expiry and revocation. The [offline tests](../app_tests.blood) advance a test clock to exercise expiry without waiting.
- The app does not query WorkOS on every page view. Revoking a session remotely can leave local access in place until the next refresh. The full browser test revokes one session, waits for token expiry and checks that the revoked session is signed out while another session refreshes successfully.
- A refresh rejected with `400 invalid_grant` ends the local session. A temporary failure can return `503` and leave the session available for a retry. See the [session guard](../app.blood).
- **Demo only.** Blood 0.0.19's TLS and cryptography are unaudited. Use disposable accounts on localhost. The verifier only handles tokens from the server's direct exchange with WorkOS. Never use the demo to accept bearer tokens from callers or protect production data.
