# Friction log: WorkOS AuthKit × Blood

Context: Blood 0.0.19, an early pre-alpha language, on Linux x86-64. I wired WorkOS AuthKit into a plain Blood web app with `pkg/http`. There was no public Laravel Blood repo to build on: `laravel/blood`, `laravel/laravel-blood` and `laravel/blood-framework` didn't resolve on 2026-12-23. This follows chan's [Laravel for Go](https://github.com/chantastic/laravel-go-authkit/blob/main/notes/FRICTION_LOG.md) and [Laravel for Rust](https://github.com/chantastic/laravel-rust-authkit/blob/main/notes/FRICTION_LOG.md) runs.

Bottom line: **AuthKit is a small amount of code in Blood, and the whole flow works against the real API.** I tested it with a real browser and a temporary WorkOS environment (`workos profile provision`, CLI 0.24.0): sign-up through `/register`, email verification, the callback, the dashboard, logout, logging back in, a refresh after the real 5-minute expiry, and logging out when a revoked session's refresh fails.

The unmodified app passed that whole run on macOS 27.2.1 on Apple silicon (M5), using Blood's own HTTPS connection to `api.workos.com`.

## AuthKit/WorkOS, ranked by severity

### 1. The app homepage URL is deprecated, but the CLI and older guides still use it

- The docs now say *"App homepage URL is deprecated"* and *"new integrations should configure a default Sign-out URI instead"* ([Sessions](https://workos.com/docs/authkit/sessions#migrating-from-app-homepage-url)).
- **New since chan's runs, and good news:** `POST /user_management/logout_uris {"uri": "http://localhost:8000"}` works with a temporary environment's API key, and it's [documented](https://workos.com/docs/reference/authkit/logout-uri). The first one becomes the default. Logout then lands on `http://localhost:8000/`.
- Not everything has caught up:
  - `workos profile provision` (CLI 0.24.0) sets neither, and its help has no flag for it. A fresh environment lists zero redirect URIs and zero sign-out URIs.
  - `workos api ls logout` doesn't list the `logout_uris` endpoints.
  - The CLI still has `config homepage-url set`, and the installer docs still say it sets the homepage URL.
- `PUT /user_management/app_homepage_url` still returns 200, and logout still falls back to it when there's no sign-out URI. It can't be cleared through that endpoint: `{"url": null}` returns 422.
- I didn't reproduce chan's `app-homepage-url-not-found` page. Seeing it needs an environment that has never had either URL, and I registered a sign-out URI here before the first logout.
- Asks: have `profile provision` set a default redirect URI and sign-out URI for localhost, or take flags for them. Add `logout_uris` to the CLI's catalog. Point `config homepage-url` at sign-out URIs.

### 2. The CLI's `config` commands reject API keys, and the hint contradicts the message

- Same as chan's runs, still true in CLI 0.24.0. `workos config homepage-url set …` with `WORKOS_API_KEY` set fails with `auth_required` and says the command *"does not accept API keys"*. Its last recovery hint is *"Or set WORKOS_API_KEY before invoking the CLI."*
- Workaround: call the REST endpoints with the API key.
- Ask: drop that hint, or let `config` use the API key for temporary environments.

### 3. `return_to` on logout is silently ignored

- Same as chan's runs. `return_to=http://localhost:8000/?bye` isn't a registered sign-out URI, so logout went to the default one with no error.
- The docs do say that `return_to` has to be a configured sign-out URI, and now the API can add one.
- Ask: say why it was ignored, at least in non-production environments.

### 4. `@example.com` is the documented test domain, but not in a temporary environment

- The [email docs](https://workos.com/docs/email) call `user@example.com` the recommended choice for test users. In a temporary environment, typing `ada@example.com` on the sign-in page sends the browser off to `dashboard.workos.com`, apparently because of the seeded test SSO connection chan's logs describe. Those runs ended on a page titled "Sign in to WorkOS". The cloud machine I used couldn't open that host, so I only saw the redirect.
- Workaround: `.test` addresses such as `ada@lovelace.test`.
- Ask: seed the test connection on a domain the docs don't recommend for something else, or label the hop.

### 5. A `.test` sign-up needs a code that's never sent

- Sign-up with a password asks for an emailed code. WorkOS drops mail to `.test` addresses, as documented, so the code has to come from the API: `GET /events?events=email_verification.created` for the ID, then `GET /user_management/email_verification/{id}` for the code.
- The [testing page](https://workos.com/docs/authkit/testing) says the code arrives in the `email_verification.created` webhook. The same event from `GET /events` has no code in it, which is why the second request is needed. It also takes a second or two to appear, so a script has to poll.
- Ask: add the two-request version to the testing page, for people without a webhook endpoint.

### 6. No `id_token` in the authenticate response

- Still true. The response has `user`, `access_token`, `refresh_token` and `authentication_method`. The user being inline suits an app this small: there's no second request. It only gets in the way of generic OpenID Connect libraries, which is what chan's logs describe.

### 7. Temporary environments can't be deleted

- Carried over from chan's runs, not re-tested. This run left one behind too.

## Blood (FYI), ranked by severity

### 1. No RS256, so AuthKit's access token can't be verified

- `pkg/jwt` signs and verifies HS256/384/512 and EdDSA. Its README lists RSA, ECDSA and JWKS fetching as out of scope. AuthKit signs access tokens with RS256.
- `pkg/tls` already has `rsa_pkcs1_verify` for certificates, but `pkg/jwt` doesn't use it.
- Workaround: the demo helper (now `Claims.decode_unverified`) decodes `sub`, `sid`, `iat` and `exp` without checking the signature. That's only safe because the token comes straight from WorkOS over TLS and stays on the server. An API that accepts AuthKit tokens from a browser can't be written this way.
- Ask: RS256 verification in `pkg/jwt`, then a JWKS helper. Most hosted login providers need both.

### 2. TLS and cryptography are unaudited

- The API key, the login code and the refresh token all travel over `pkg/tls`. Its README and `std.crypto`'s both say not to use them in production.
- Workaround: none. The README of this repo says it's a demo.

### 3. The HTTP client has no proxy support

- `pkg/http`'s client doesn't read `HTTPS_PROXY`, and I found no `CONNECT` tunnel support. I hit this on a cloud machine where all traffic has to go through a proxy. The login redirect works, because the browser does it, and then the callback fails with `dns api.workos.com: no address found`.
- Ask: honor `HTTPS_PROXY`, or say in the README that it isn't supported.

### 4. A failed request's description leaves out the response body

- Repro: open `/callback` with a valid state and `code=nope`. The log says `HTTP 400 Bad Request`. WorkOS's answer says `invalid_grant: The code 'nope' has expired or is invalid.`
- This is on purpose: the source says bodies are left out so credentials aren't printed. It's a good default, but the first debugging session needs the body.
- Ask: point to the body in the docs for `describe()`.

### 5. `std.url.push_query` doesn't add `?` or `&`

- `push_query(mut s, key, value)` appends only `key=value`. Call it twice and the pairs run together. `push_with_query` picks the separator, but its name doesn't say that's the difference.
- Workaround: a six-line `url` helper in `workos.blood`.
- Ask: a `std.url` function that takes a base and a list of pairs.

### 6. No redirect response helper

- `http.Response` has `text` and `html` but nothing I could find for redirects, so this app builds one with `Response.empty(303).with_header("Location", to)`. Every login flow needs it.

### 7. `blood pkg add http` prints what to approve instead of offering to add it

- It exits with 3 and prints a `Dep` line and three `Grant` lines to copy into `package.blood`. Showing the capabilities is a good idea. Copying four lines by hand for a first web app isn't.
- Its output has a `--caps` flag for the direct dependency, but shows no flag for the three transitive grants.
- Ask: an `--approve` flag, or a prompt.

### 8. No `.env` loading

- Nothing in `std` or the CLI reads `.env`. Workaround: `set -a; . ./.env; set +a` before `blood run`, in every new shell.

### 9. `blood lint` reports on dependencies

- All 28 advice lines on this repo are about `http` and `tls`. None are about the app, which makes a real finding easy to miss.
- Ask: hide dependency lints by default.

### Small things

- On a machine that has never fetched `http`, `blood check`, `blood test` and `blood run` all stop with `run blood pkg fetch`. It's easy to miss, because later clones on the same machine work without it.
- `std.sys.Random.Fixed` returns the same bytes on every call, so a test can't show that two IDs differ.
- `http.RouteConflict` is an enum and most other errors here are structs, so `RouteConflict { .. }` in a `catch` doesn't compile. Binding it with `e =>` does.
- HTTP is in `pkg/http`, not `std`. I looked in `std` first.

### What was already there

I expected to write these by hand and didn't have to:

- Cookies: `http.Cookie` reads and formats them, with `HttpOnly` and `SameSite=Lax` as defaults. It also has `sign` and `verify`.
- HMAC and constant-time comparison: `std.crypto` has HMAC-SHA-2, HKDF, ChaCha20-Poly1305 and `ct_eq`.
- Unpadded base64url for reading a JWT: `std.enc.base64_decode_vec(…, .UrlNoPad)`.
- Form parsing: `http.Form.parse`. AuthKit accepts JSON, so this app doesn't need form encoding.

## What worked well

- **Tests replace the network by type.** `Web` declares that it needs `http.Client`, `Clock` and `Random`, so a test can't reach the network by accident. `provide { Offline, http.Client.Stub(…) }` is the whole setup.
- **Expiry tests don't sleep.** `Clock.Test` moves time forward, so refresh is tested in milliseconds. All 16 tests run in about a second, compile included.
- **Compiler errors named the fix.** The app took five compile errors, and each message pointed at the right change.
- **`blood lint` found a real problem.** `silent_catch` flagged that failed sign-ins and refreshes weren't logged anywhere.
- **It's small.** Without the pages, the app is about 310 lines, and the WorkOS part is 127 of them. The pages are another 290, nearly all of it the blood bag.
