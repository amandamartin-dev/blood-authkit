---
name: blood-authkit
description: Run the Blood AuthKit demo unattended or add WorkOS hosted login, server-side sessions, refresh and logout to a Blood web app using pkg/http.
---

# WorkOS AuthKit for Blood

**Default to unattended verification.** A trial needs no WorkOS account, dashboard login, personal inbox, API key from the user or manual signup. The browser test creates a disposable user. Never request a password or verification code from the user for this path.

Use only test accounts. Blood 0.0.19 is pre-alpha and its TLS and crypto are unaudited. This demo decodes claims without verifying the JWT signature. Explain this limitation before adapting it. Never use this implementation to accept bearer tokens or protect production data.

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

From the reference root run **`./setup.sh --verify`**. It fetches dependencies, checks and tests Blood, installs Playwright and Chromium, provisions a temporary WorkOS environment and registers both localhost URIs. Do not start a separate server first.

[The browser test](../../e2e/e2e.cjs) starts Blood, opens hosted signup with a unique `.test` address and random password, polls for the matching `email_verification.created` event, and retrieves that verification by ID. It submits the code, checks the session cookie and donor card, triggers a real refresh, reloads to check the stamp, logs out and stops the server. Do not use `example.com`, which can route to a test SSO connection.

Read the exit code and final JSON. Only report hosted verification after a zero exit with `ok: true` and `signup: "automated"`. Use `--full` for natural expiry and revocation. If asked to leave a server running, then run `./setup.sh --run` in a separate process, check the home page and share the localhost URL. The test user stays in the sandbox and the test's browser session ends.

## Integrate into an existing app

1. Use the target's Blood namespace and HTTP layer. Compare [package.blood](../../package.blood) for the HTTP dependency and grants. Merge only the missing entries, then run `blood pkg lock` if the manifest changed and `blood pkg fetch`. For other Blood versions check the installed APIs and [Blood's skill](https://github.com/anomalyco/blood/tree/v0.0.19/skills/blood).
2. Adapt [workos.blood](../../workos.blood) and [sessions.blood](../../sessions.blood). Keep only email, claims and refresh token in the session. Omit the demo's `refreshed` field, initializer, history updates and donor-card UI. Keep the raw access token confined to the HTTPS exchange. Keep `Claims.decode_unverified` private. Production requires an audited runtime and verified signature, issuer, application binding and expiry.
3. Merge [app.blood](../../app.blood) handlers into the target router with unused route IDs. Preserve state verification, cookie flags, no-store responses, session ID rotation and POST logout. Use `require_session()` for every protected handler and handle `Blocked` centrally. Omit the demo's forced refresh route, button and `force` argument. Retain automatic refresh, bounded retries and terminal error handling. Use [main.blood](../../main.blood) for the service wiring.
4. With localhost:8000 available, run `./setup.sh` in the reference checkout to prepare a temporary environment. Its ignored `.env` holds `WORKOS_CLIENT_ID`, `WORKOS_API_KEY` and `WORKOS_REDIRECT_URL`. Pass only these values privately to the target process, for example using Node's `util.parseEnv` and `spawn` with an environment object. Never print values, source untrusted shell files, overwrite existing credentials or commit secrets. If the app uses a different port or path, register its exact callback and sign-out URI in the temporary environment and set the matching redirect URL. Supply the registered `return_to` on logout when the default points elsewhere.
5. Adapt [app_tests.blood](../../app_tests.blood) to the actual routes. Cover wrong state, a valid callback, guest redirects, live and expired sessions, returned refresh tokens, temporary errors, terminal rejection and logout. Run `blood check` and `blood test` in the target. Adapt the browser test's selectors and assertions to the target UI and test its protected route. A passing reference run proves only the reference app.

## Troubleshooting

- `existing_env_preserved` means use a fresh demo checkout. Never delete a user's file. `--existing --run` is only for an explicitly selected sandbox with the callback `http://localhost:8000/callback` and default sign-out URI `http://localhost:8000` already configured.
- `env_must_be_ignored_and_untracked` means check Git and `.gitignore` before provisioning. Keep the generated `.env` private. Rerunning setup resumes partial URI registration.
- If Chromium is already installed as Chrome, set `BROWSER_CHANNEL=chrome`. For compiler failures, run `blood check` and `blood test` directly. Blood's HTTP client lacks proxy support. If live access is unavailable, run `./setup.sh --check` and `node --test scripts/*.test.mjs` and report the blocked step.
- Return the revision, changed files, checks run, outcomes and blockers. Omit keys, codes, callback URLs with query strings, cookies, passwords and raw browser logs. See [the integration notes](../../notes/FRICTION_LOG.md) for more context.
