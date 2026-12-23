---
name: blood-authkit
description: Run the Blood AuthKit demo unattended or add hosted login to a local, non-production Blood prototype with PKCE and verified WorkOS sessions.
---

# WorkOS AuthKit for Blood

Read the [runtime and security limits](../../README.md#before-you-run-or-adapt-this-demo) in the same checkout before setup. Blood 0.0.19 lacks RS256 verification and JWKS retrieval. Every sign-in and refresh requires a Node.js 22+ subprocess with HTTPS access to WorkOS discovery and signing keys.

**Default to unattended verification.** A trial needs no WorkOS account, dashboard login, personal inbox, API key from the user or manual signup. The browser test creates a disposable user. Never request a password or verification code from the user for this path.

**Local sandbox only.** Blood 0.0.19 is pre-alpha and its TLS and crypto are unaudited. Use disposable accounts. Never adapt this demo to a deployed app, accept caller-supplied tokens or handle real user data. If the target is intended for production, stop and recommend a supported AuthKit SDK. Never disable token verification to get a passing run.

## Detect

- For the demo, work in a fresh Git checkout of `https://github.com/amandamartin-dev/blood-authkit`, or use the supplied checkout. For an integration, keep the reference checkout separate from the target app.
- Record `git rev-parse HEAD` and use the skill, source and tests from that one revision. Prefer a user-specified tag or commit. Read the target's instructions, `package.blood`, routes, layers and tests before editing.
- Check Git, Node 22+, npm, npx, Blood 0.0.19, a free port 8000 and direct HTTPS access to WorkOS. The reference supports macOS and Linux. If Blood is missing, install the pinned release in the user environment using the [official installer](https://github.com/anomalyco/blood/blob/v0.0.19/tools/install/install.sh).

```sh
installer=$(mktemp)
curl -fsSL https://raw.githubusercontent.com/anomalyco/blood/v0.0.19/tools/install/install.sh -o "$installer" &&
  sh "$installer" --version 0.0.19
rm -f "$installer"
export PATH="$HOME/.blood/bin:$PATH"
blood --version
```

## Run the demo

From the reference root run **`./setup.sh --verify`**. It fetches dependencies, checks and tests Blood, installs the pinned Node verifier, Playwright and Chromium, provisions a temporary WorkOS environment and registers both localhost URIs. Do not start a separate server first.

[The browser test](../../e2e/e2e.cjs) starts Blood, opens hosted signup with a unique `.test` address and random password, polls for the matching `email_verification.created` event, and retrieves that verification by ID. It submits the code, checks the session cookie and donor card, triggers a real refresh, reloads to check the stamp, logs out and stops the server. Do not use `example.com`, which can route to a test SSO connection.

Read the exit code and final JSON. Only report hosted verification after a zero exit with `ok: true` and `signup: "automated"`. Use `--full` for natural expiry and revocation. If asked to leave a server running, then run `./setup.sh --run` in a separate process, check the home page and share the localhost URL. The test user stays in the sandbox and the test's browser session ends.

## Integrate into a local prototype

1. Use the target's Blood namespace and HTTP layer. Compare [package.blood](../../package.blood) for the HTTP dependency and grants. Merge only the missing entries, then run `blood pkg lock` if the manifest changed and `blood pkg fetch`. For other Blood versions check the installed APIs and [Blood's skill](https://github.com/anomalyco/blood/tree/v0.0.19/skills/blood).
2. Preserve the full verification path in [workos.blood](../../workos.blood), [verifier.blood](../../verifier.blood) and [sessions.blood](../../sessions.blood). Include [the Node helper](../../scripts/verify-token.mjs), its package manifest and lockfile. Keep the verifier in its own directory. For the reference layout, run `npm ci --prefix scripts --ignore-scripts`. If the target already uses `scripts/`, choose a separate directory and adjust the prefix. Match the helper path to the target layout and pass the absolute Node executable path as `AUTHKIT_NODE`. Use only the live JOSE layer. Keep raw tokens out of arguments, logs, responses and files.
3. Adapt [app.blood](../../app.blood) and [main.blood](../../main.blood). Preserve state, S256 PKCE, the short-lived HttpOnly transaction cookie, session ID rotation, no-store responses, POST logout and the session guard on every protected route. Hide expired identity data on public pages. Retain automatic refresh and bounded retries. Omit the demo's forced refresh route, stamp history and donor-card UI.
4. With localhost:8000 available, run `./setup.sh` in the reference checkout to prepare a temporary environment. Its ignored `.env` holds `WORKOS_CLIENT_ID`, `WORKOS_API_KEY` and `WORKOS_REDIRECT_URL`. Pass those three values and the absolute `AUTHKIT_NODE` path privately to the target process, for example using Node's `util.parseEnv` and `spawn` with an environment object. Never print values, source untrusted shell files, overwrite existing credentials or commit secrets. If the app uses a different port or path, register its exact callback and sign-out URI in the temporary environment and set the matching redirect URL. Supply the registered `return_to` on logout when the default points elsewhere.
5. Adapt [app_tests.blood](../../app_tests.blood) to the actual routes. Cover wrong state, a valid callback, guest redirects, live and expired sessions, returned refresh tokens, temporary errors, terminal rejection and logout. Test wrong issuer, client, signature and expired tokens. Run `blood check` and `blood test` in the target. Adapt the browser test's selectors and assertions to the target UI and test its protected route. A passing reference run proves only the reference app.

## Troubleshooting

- `existing_env_preserved` means use a fresh demo checkout. Never delete a user's file. `--existing --run` is only for an explicitly selected sandbox with the callback `http://localhost:8000/callback` and default sign-out URI `http://localhost:8000` already configured.
- `env_must_be_ignored_and_untracked` means check Git and `.gitignore` before provisioning. Keep the generated `.env` private. Rerunning setup resumes partial URI registration.
- The verifier requires HTTPS access to WorkOS discovery and signing keys. Use a fresh temporary environment with the default issuer. If verification fails, report the failure without sharing claims or weakening the checks.
- If Chromium is already installed as Chrome, set `BROWSER_CHANNEL=chrome`. For compiler failures, run `blood check` and `blood test` directly. Blood's HTTP client lacks proxy support. If live access is unavailable, run `./setup.sh --check` and `npm ci --prefix scripts --ignore-scripts && node --test scripts/*.test.mjs` and report the blocked step.

## Report the result

Return the revision, changed files, checks run, outcomes and blockers. Distinguish offline tests from hosted verification. Always mention that Blood's TLS and crypto are unaudited, the demo is local only, Node.js is required at runtime and a revoked session may retain access until the next refresh at token expiry. Omit keys, codes, callback URLs with query strings, cookies, passwords and raw browser logs. See [the integration notes](../../notes/FRICTION_LOG.md) for more context.
