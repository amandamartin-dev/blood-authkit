# WorkOS AuthKit for Blood

[Blood](https://github.com/anomalyco/blood) has HTTP but no login. This repo adds [WorkOS AuthKit](https://authkit.com) to a small Blood web app: hosted sign-in, sign-up, SSO, passkeys, and MFA, through two URLs and one POST. It uses the same `.env` keys as Laravel's WorkOS starter kit.

> **Demo, not production.** Blood is pre-alpha and its TLS and cryptography are unaudited (see [Blood's README](https://github.com/anomalyco/blood#readme)).

This is a personal project, not an official WorkOS or Blood one.

![The home page: "Sign in Blood" in big red letters, with sign in and sign up buttons](notes/media/home.jpg)

![The dashboard: a blood bag that drains as the access token runs out, next to a donor card with the WorkOS user and session IDs](notes/media/dashboard.jpg)

The bag is the access token. It drains over 5 minutes, and when it runs dry the app refreshes the token, refills the bag, and stamps the donor card.

## Add AuthKit to your app

The quickest way is to give your coding agent the skill in this repo. It has every file, the WorkOS setup, the tests to write, and the gotchas.

**Option 1: paste this prompt** into Claude Code, Codex, Cursor, or any agent that can fetch URLs:

```text
Add WorkOS AuthKit login to this Blood app. Follow this skill:
https://raw.githubusercontent.com/amandamartin-dev/blood-authkit/main/skills/blood-authkit/SKILL.md
```

**Option 2: save the skill** into your app, then ask your agent to use it:

```sh
mkdir -p .claude/skills/blood-authkit && curl -fsSL \
  https://raw.githubusercontent.com/amandamartin-dev/blood-authkit/main/skills/blood-authkit/SKILL.md \
  -o .claude/skills/blood-authkit/SKILL.md
```

**Option 3: copy the whole skill** and paste it into your agent:

<details>
<summary>Show SKILL.md</summary>

````markdown
---
name: blood-authkit
description: Add WorkOS AuthKit login (hosted sign-in, sign-up, SSO, passkeys, MFA) to a Blood web app, with server-side sessions, token refresh and logout. Use when someone asks to add auth, login, sign-up, SSO, or WorkOS to an app written in Blood (`.blood` files, `package.blood`) that serves HTTP with `pkg/http`.
---

# WorkOS AuthKit for Blood

Blood has an HTTP server and client (`pkg/http`) but no login. This skill hands the login pages to WorkOS AuthKit. The app builds two URLs, makes one POST to trade a code for tokens, and makes the same POST again to refresh them.

It uses the same `.env` keys as Laravel's WorkOS starter kit: `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_REDIRECT_URL`.

Reference implementation: https://github.com/amandamartin-dev/blood-authkit (built against Blood 0.0.19). The code below is copied from it, except the pages: the demo's are a joke about blood donation, and these are plain. The namespace is `authkit`; use the app's own.

## Before you start

- **This is for demos.** Blood is pre-alpha, and its TLS and cryptography are unaudited. Say so to the user before putting this in front of real accounts.
- Blood changes fast. Run `blood --version`. If it isn't 0.0.19, check the names below against the installed source in `~/.blood` or https://github.com/anomalyco/blood. Don't guess APIs from Rust or Go. If something below no longer exists, follow the source and keep the same design.
- Read Blood's own skill first if the agent doesn't have it: https://github.com/anomalyco/blood/tree/HEAD/skills/blood
- Match the app's existing routes, layers and pages. Adapt instead of overwriting.
- Never print, log, or commit `WORKOS_API_KEY`. `.env` stays gitignored.

## How it works

1. `GET /login` saves a random `state` in a short-lived cookie and redirects to AuthKit (`/user_management/authorize?provider=authkit`). `GET /register` does the same with `screen_hint=sign-up`.
2. AuthKit redirects back to `GET /callback` with a `code` and the `state`. The app compares the state with the cookie, then posts the code to `/user_management/authenticate`. The API key is the client secret.
3. The response has the user inline, plus an access token and a refresh token. The app reads the user ID (`sub`), the session ID (`sid`), and the issue and expiry times (`iat`, `exp`) from the access token.
4. The tokens stay in server memory. The browser gets a cookie holding a random session ID and nothing else.
5. On `GET /dashboard`, an expired access token is refreshed. If WorkOS refuses, the user is logged out.
6. `POST /logout` clears the local session, then sends the browser to `/user_management/sessions/logout?session_id=…` so AuthKit ends its session too.

## 1. Get WorkOS credentials

If the user has a WorkOS account, use the environment's API key (`sk_…`) and client ID (`client_…`) from the dashboard. If not, this makes a temporary environment with no sign-up:

```sh
npx workos profile provision --json   # prints an API key, client ID, and AuthKit domain
```

Then register the redirect URI and a sign-out URI, which is where AuthKit sends people after logout. The first one of each becomes the default. Both calls work with just the API key:

```sh
curl -X POST https://api.workos.com/user_management/redirect_uris \
  -H "Authorization: Bearer $WORKOS_API_KEY" -H "Content-Type: application/json" \
  -d '{"uri": "http://localhost:8000/callback"}'

curl -X POST https://api.workos.com/user_management/logout_uris \
  -H "Authorization: Bearer $WORKOS_API_KEY" -H "Content-Type: application/json" \
  -d '{"uri": "http://localhost:8000"}'
```

## 2. Environment

`.env.example`, copied to `.env` and filled in:

```sh
# From `npx workos profile provision --json`, or your WorkOS dashboard.
WORKOS_CLIENT_ID=
WORKOS_API_KEY=
WORKOS_REDIRECT_URL=http://localhost:8000/callback
```

Add `.env` and `.blood/` to `.gitignore`. Blood doesn't read `.env` files, so load it in the shell: `set -a; . ./.env; set +a`.

## 3. The http package

HTTP lives in `pkg/http`, not in `std`. `blood pkg add http` prints the capabilities to approve and changes nothing, so paste them into `package.blood` yourself, then run `blood pkg lock`:

```blood
Package {
    name: "blood-authkit"
    version: "0.1.0"
    entry: "authkit.main"
    toolchain: "0.0.19"
    deps: [
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
    ]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
```

## 4. The WorkOS client

`workos.blood`:

```blood
/// WorkOS AuthKit: three URLs, two token calls and the session claims in the access token.
namespace authkit

priv const API: str = "https://api.workos.com"

/// The same settings as Laravel's WorkOS starter kit.
pub struct WorkOS {
    pub client_id: str
    pub api_key: str
    pub redirect_url: str
}

@derive(Eq, Show)
pub struct MissingEnv { pub name: str }

/// The user as WorkOS returns it, inline in the authenticate response.
@derive(std.Json)
pub struct User { pub id: str, pub email: str }

@derive(std.Json)
pub struct Tokens { pub access_token: str, pub refresh_token: str }

@derive(std.Json)
priv struct SignIn { user: User, access_token: str, refresh_token: str }

/// Why WorkOS didn't answer with a session.
@derive(Eq, Show)
pub struct Refused { pub why: str }

/// What this app reads from the access token: the user ID, the AuthKit session ID, and when it was
/// issued and expires, in Unix seconds.
@derive(std.Json)
pub struct Claims { pub sub: str, pub sid: str, pub iat: i64, pub exp: i64 }

@derive(std.Json)
priv struct CodeGrant { client_id: str, client_secret: str, grant_type: str, code: str }

@derive(std.Json)
priv struct RefreshGrant { client_id: str, client_secret: str, grant_type: str, refresh_token: str }

pub fn WorkOS.from_env() -> WorkOS needs { std.sys.Env } fails { MissingEnv } {
    WorkOS {
        client_id: required("WORKOS_CLIENT_ID")?
        api_key: required("WORKOS_API_KEY")?
        redirect_url: std.sys.Env.var_non_empty("WORKOS_REDIRECT_URL") ?? "http://localhost:8000/callback"
    }
}

priv fn required(name: str) -> str needs { std.sys.Env } fails { MissingEnv } {
    std.sys.Env.var_non_empty(name) ?? fail MissingEnv { name: name.clone() }
}

/// AuthKit's hosted page. `sign_up` opens it on the sign-up screen.
pub fn WorkOS.authorize_url(w: WorkOS, state: str, sign_up: bool) -> str {
    let query: Vec<(str, str)> = [
        ("response_type", "code"),
        ("client_id", w.client_id.clone()),
        ("redirect_uri", w.redirect_url.clone()),
        ("provider", "authkit"),
        ("state", state.clone()),
    ]
    if sign_up { query.push(("screen_hint", "sign-up")) }
    url("/user_management/authorize", query)
}

priv fn url(path: str, query: Vec<(str, str)>) -> str {
    let out = "$API$path"
    for i in 0..query.len() {
        out.push(if i == 0 { "?" } else { "&" })
        std.url.push_query(mut out, query[i].0, query[i].1)
    }
    out
}

/// Trades the callback's code for a session.
pub fn WorkOS.exchange(w: WorkOS, code: str) -> Session needs { http.Client } fails { Refused } {
    let answer = authenticate<CodeGrant, SignIn>(CodeGrant {
        client_id: w.client_id.clone()
        client_secret: w.api_key.clone()
        grant_type: "authorization_code"
        code: code.clone()
    })?
    let SignIn { user, access_token, refresh_token } = answer
    session_of(user.email, Tokens { access_token, refresh_token })?
}

/// `session` with new tokens. Fails once the AuthKit session has ended, for example when it's
/// revoked in the dashboard.
pub fn WorkOS.refresh(w: WorkOS, session: Session) -> Session needs { http.Client } fails { Refused } {
    let tokens = authenticate<RefreshGrant, Tokens>(RefreshGrant {
        client_id: w.client_id.clone()
        client_secret: w.api_key.clone()
        grant_type: "refresh_token"
        refresh_token: session.tokens.refresh_token.clone()
    })?
    session_of(session.email.clone(), move tokens)?
}

priv fn authenticate<G: std.Json, A: std.Json>(grant: G) -> A needs { http.Client } fails { Refused } {
    let req = http.ClientRequest.post("$API/user_management/authenticate").with_json(grant)
    try { http.Client.execute(req)?.filter_status_ok()?.json<A>()? } catch {
        e => fail Refused { why: e.describe() }
    }
}

priv fn session_of(move email: str, move tokens: Tokens) -> Session fails { Refused } {
    let claims = try { Claims.read(tokens.access_token)? } catch {
        std.Malformed { .. } => fail Refused { why: "the access token isn't a JWT" }
        std.json.Bad { .. } => fail Refused { why: "the access token has no sub, sid, iat or exp claim" }
    }
    Session { email, tokens, claims, refreshed: [] }
}

/// Ends the AuthKit session, then sends the browser to the default sign-out URI set in WorkOS.
pub fn logout_url(sid: str) -> str {
    url("/user_management/sessions/logout", [("session_id", sid.clone())])
}

/// Reads the claims without checking the signature. That's only safe because the token comes
/// straight from WorkOS over TLS and never leaves this server. `pkg/jwt` has no RS256, which
/// AuthKit signs with, so never pass a token from a browser or another service to this.
pub fn Claims.read(access_token: str) -> Claims fails { std.Malformed, std.json.Bad } {
    let parts = access_token.split(".")
    if parts.len() != 3 { fail std.Malformed { at: 0 } }
    let payload = std.enc.base64_decode_vec(parts[1], .UrlNoPad)?
    std.json.decode<Claims>(std.text.from_utf8(payload)?)?
}
```

## 5. Sessions

`sessions.blood`. `Sessions` is a service, so a database-backed layer can replace `Sessions.Memory` without touching the routes. Such a layer has to encrypt the refresh token.

```blood
/// Signed-in sessions, kept in memory. The browser only holds a random ID.
namespace authkit

pub struct Session {
    pub email: str
    pub tokens: Tokens
    pub claims: Claims
    /// When its access token was refreshed, in Unix seconds.
    pub refreshed: Vec<i64>
}

pub service Sessions {
    fn find(id: str) -> Option<Session>
    fn save(id: str, move session: Session)
    fn remove(id: str)
}

pub layer Sessions.Memory: Sessions {
    let sessions: std.sync.Shared<std.sync.Mutex<Map<str, Session>>> =
        std.sync.Shared.new_mutex<Map<str, Session>>(Map.new())

    fn find(id: str) -> Option<Session> {
        std.sync.Shared.with_mutex(sessions, { mut all => all.get_cloned(id) })
    }
    fn save(id: str, move session: Session) {
        std.sync.Shared.with_mutex(sessions, { mut all => all.insert(id.clone(), move session) })
    }
    fn remove(id: str) {
        std.sync.Shared.with_mutex(sessions, { mut all => { let _ = all.remove(id) } })
    }
}
```

## 6. Routes

`app.blood`. If the app already has an `http.App` layer, add these routes and handlers to it instead.

```blood
/// The web app: public home page, AuthKit login, a protected dashboard and logout.
namespace authkit

priv const SESSION: str = "authkit_session"
priv const STATE: str = "authkit_state"

pub layer Web(move workos: WorkOS): http.App needs { http.Client, Sessions, std.sys.Clock, std.sys.Random, std.sys.Stdio } {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } {
        b.add(.Get, "/", 0)?
        b.add(.Get, "/login", 1)?
        b.add(.Get, "/register", 2)?
        b.add(.Get, "/callback", 3)?
        b.add(.Get, "/dashboard", 4)?
        b.add(.Post, "/logout", 5)?
    }

    fn handle(mut req: http.Request) -> http.Response {
        if http.unmatched_response(req) is .Some(answer) { return answer }
        let answer = try {
            match req.route_id {
                0 => home(req)
                1 => login(workos, false)?
                2 => login(workos, true)?
                3 => callback(workos, req)?
                4 => dashboard(workos, req)
                _ => logout(workos, req)
            }
        } catch {
            std.os.Errno { .. } => http.Response.text(500, "No randomness available.\n")
        }
        answer.with_header("Cache-Control", "no-store")
    }
}

priv fn home(req: http.Request) -> http.Response needs { Sessions } {
    let session: Option<Session> = match current(req) { .Some((_, s)) => .Some(s), .None => .None }
    home_page(session)
}

/// Sends the browser to AuthKit, remembering a random `state` for the callback to check.
priv fn login(workos: WorkOS, sign_up: bool) -> http.Response needs { std.sys.Random } fails { std.os.Errno } {
    let state = random_id()?
    let answer = redirect(workos.authorize_url(state, sign_up))
    set_cookie(workos, move answer, STATE, state, .Some(600))
}

priv fn callback(workos: WorkOS, req: http.Request) -> http.Response
    needs { http.Client, Sessions, std.sys.Random, std.sys.Stdio }
    fails { std.os.Errno } {
    let state = query(req, "state")
    let expected = cookie(req, STATE)
    if state.is_empty() || !std.crypto.ct_eq(state, expected) {
        return http.Response.text(400, "That login link has expired. Go back and try again.\n")
    }
    // AuthKit sends `error` instead of `code` when someone cancels.
    let code = query(req, "code")
    if code.is_empty() { return set_cookie(workos, redirect("/"), STATE, "", .Some(0)) }

    let session = try { workos.exchange(code)? } catch {
        Refused { why } => {
            std.sys.Stdio.eprintln("Sign-in failed: $why")
            return http.Response.text(502, "WorkOS couldn't sign you in. Go back and try again.\n")
        }
    }
    if current(req) is .Some((old, _)) { Sessions.remove(old) }
    let id = random_id()?
    Sessions.save(id, move session)
    let answer = set_cookie(workos, redirect("/dashboard"), SESSION, id, .None)
    set_cookie(workos, move answer, STATE, "", .Some(0))
}

priv fn dashboard(workos: WorkOS, req: http.Request) -> http.Response
    needs { http.Client, Sessions, std.sys.Clock, std.sys.Stdio } {
    let .Some((id, session)) = current(req) else { return redirect("/login") }
    let now = std.time.wall_ns() / 1_000_000_000
    if session.claims.exp <= now {
        let refreshed = session.refreshed.clone()
        session = try { workos.refresh(session)? } catch {
            // The AuthKit session has ended, so this one ends too.
            Refused { why } => {
                std.sys.Stdio.eprintln("Logged out, the refresh failed: $why")
                Sessions.remove(id)
                return set_cookie(workos, redirect("/"), SESSION, "", .Some(0))
            }
        }
        refreshed.push(now)
        session.refreshed = refreshed
        Sessions.save(id, session.clone())
    }
    dashboard_page(session, now)
}

/// Ends the local session, then AuthKit's. `SameSite=Lax` keeps other sites from posting here
/// with the session cookie.
priv fn logout(workos: WorkOS, req: http.Request) -> http.Response needs { Sessions } {
    let .Some((id, session)) = current(req) else { return redirect("/") }
    Sessions.remove(id)
    set_cookie(workos, redirect(logout_url(session.claims.sid)), SESSION, "", .Some(0))
}

/// The signed-in session and its ID.
priv fn current(req: http.Request) -> Option<(str, Session)> needs { Sessions } {
    let id = cookie(req, SESSION)
    let session = Sessions.find(id)?
    .Some((id, session))
}

priv fn random_id() -> str needs { std.sys.Random } fails { std.os.Errno } {
    std.enc.hex_str(std.sys.Random.bytes(32)?)
}

priv fn cookie(req: http.Request, name: str) -> str {
    http.Cookie.get(req.header("Cookie") ?? "", name) ?? ""
}

priv fn query(req: http.Request, name: str) -> str {
    std.url.query_param(std.bytes.to_str(req.query()) ?? "", name) ?? ""
}

/// `max_age` 0 deletes the cookie. Cookies are `HttpOnly` and `SameSite=Lax`, and `Secure`
/// whenever the app is served over HTTPS.
priv fn set_cookie(workos: WorkOS, move answer: http.Response, name: str, value: str, max_age: Option<u64>) -> http.Response {
    let options = http.CookieOptions { secure: workos.redirect_url.starts_with("https://"), max_age }
    match http.Cookie.format(name, value, options) {
        .Some(line) => answer.with_added_header("Set-Cookie", line)
        .None => answer
    }
}

priv fn redirect(to: str) -> http.Response {
    http.Response.empty(303).with_header("Location", to)
}
```

`pages.blood` is plain on purpose. If the app already has pages, use its own layout and keep the two functions:

```blood
/// The pages. Swap this file for your own: the login code only calls `home_page` and `dashboard_page`.
namespace authkit

priv fn home_page(session: Option<Session>) -> http.Response {
    let b = document("Home")
    match session {
        .Some(s) => {
            b.elem("p", [], "Signed in as ${s.email}")
            b.raw("<p><a href=\"/dashboard\">Dashboard</a></p>")
            log_out(mut b)
        }
        .None => b.raw("<p><a href=\"/login\">Log in</a> or <a href=\"/register\">create an account</a></p>")
    }
    http.Response.html(200, b.finish())
}

/// `now` is in Unix seconds.
priv fn dashboard_page(session: Session, now: i64) -> http.Response {
    let b = document("Dashboard")
    b.elem("p", [], "Signed in as ${session.email}")
    b.elem("p", [], "User: ${session.claims.sub}")
    b.elem("p", [], "Session: ${session.claims.sid}")
    b.elem("p", [], "The access token expires in ${session.claims.exp - now} seconds. Refreshes so far: ${session.refreshed.len()}")
    b.raw("<p><a href=\"/\">Home</a></p>")
    log_out(mut b)
    http.Response.html(200, b.finish())
}

priv fn document(title: str) -> http.HtmlBuf {
    let b = http.HtmlBuf.new()
    b.raw("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">")
    b.raw("<style>body{font:18px/1.5 system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem}</style>")
    b.elem("title", [], title)
    b.elem("h1", [], title)
    b
}

priv fn log_out(mut b: http.HtmlBuf) {
    b.raw("<form method=\"post\" action=\"/logout\"><button>Log out</button></form>")
}
```

## 7. Serve it

`main.blood`:

```blood
/// Serves the app on http://localhost:8000.
namespace authkit

pub fn main() -> u8 {
    provide { http.Client.Host } {
        try {
            let workos = WorkOS.from_env()?
            provide { Sessions.Memory, Web(move workos) } {
                std.sys.Stdio.eprintln("Listening on http://localhost:8000")
                http.serve(8000)?
            }
            0
        } catch {
            MissingEnv { name } => { std.sys.Stdio.eprintln("Set $name. See .env.example."); 1 }
            std.sys.IoError { path, kind } => { std.sys.Stdio.eprintln("Couldn't serve on port 8000: $kind $path"); 1 }
            e => { std.sys.Stdio.eprintln("$e"); 1 }
        }
    }
}
```

## 8. Tests

`blood test` runs with no network and no WorkOS account. `http.Client.Stub` answers for WorkOS, `Clock.Test` moves time past the token's expiry, and `Random.Fixed` makes the state predictable. Cover:

- `/login` redirects to the exact authorize URL and sets the state cookie. `/register` adds `screen_hint=sign-up`.
- A callback with a wrong, missing or empty state gets a 400 and makes no request to WorkOS.
- A good callback posts the code, starts a session, and puts no token in any response header.
- A code WorkOS refuses starts no session. Cancelling at AuthKit goes home.
- A live access token makes no requests. An expired one is refreshed once, and the next refresh uses the new refresh token.
- A failed refresh removes the session and clears the cookie.
- Logout redirects to `…/user_management/sessions/logout?session_id=…`.
- The dashboard shows the user and session IDs, and no token.

`app_tests.blood`:

```blood
/// The whole login flow with the network, clock and randomness replaced: no WorkOS account needed.
namespace authkit

priv const AUTHENTICATE: str = "/user_management/authenticate"
priv const SIGNED_IN: str = "Cookie: authkit_session=abc"

priv bundle Offline = { std.sys.Clock.Test, std.sys.Random.Fixed, std.sys.Stdio.Null, Sessions.Memory }

priv fn test_workos() -> WorkOS {
    WorkOS { client_id: "client_123", api_key: "sk_test_123", redirect_url: "http://localhost:8000/callback" }
}

/// An access token shaped like AuthKit's. Only the claims matter here.
priv fn token(exp: i64) -> str {
    let claims = std.enc.base64_str("{\"iss\":\"https://api.workos.com\",\"sub\":\"user_1\",\"sid\":\"session_1\",\"iat\":${exp - 300},\"exp\":$exp}", .UrlNoPad)
    "e30.$claims.c2ln"
}

priv fn authenticated(exp: i64, refresh_token: str) -> str {
    let access_token = token(exp)
    "{\"user\":{\"object\":\"user\",\"id\":\"user_1\",\"email\":\"ada@lovelace.dev\",\"first_name\":null},\"organization_id\":null,\"access_token\":\"$access_token\",\"refresh_token\":\"$refresh_token\",\"authentication_method\":\"Password\"}"
}

/// Saves a session whose access token expires at `exp`, under the ID in `SIGNED_IN`.
priv fn save_session(exp: i64) needs { Sessions } {
    Sessions.save("abc", Session {
        email: "ada@lovelace.dev"
        tokens: Tokens { access_token: token(exp), refresh_token: "refresh_1" }
        claims: Claims { sub: "user_1", sid: "session_1", iat: exp - 300, exp }
        refreshed: []
    })
}

priv fn location(answer: http.Response) -> str { answer.header("Location") ?? "" }

priv fn body(answer: http.Response) -> str { std.bytes.to_str(answer.body.as_bytes()) ?? "" }

priv fn sent(i: u64) -> str needs { http.ClientStubCtrl } {
    match http.ClientStubCtrl.requests()[i].body {
        .Json { data } => data.clone()
        _ => ""
    }
}

/// The value `/login` puts in the state cookie, which `Random.Fixed` makes the same every time.
priv fn state() -> str needs { std.sys.Random } fails { std.os.Errno } { random_id()? }

test "the home page offers login to guests and logout to users" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        assert body(http.call(.Get, "/")).contains("href=\"/login\"")
        save_session(300)
        let home = body(http.call(.Get, "/", SIGNED_IN))
        assert home.contains("ada@lovelace.dev")
        assert home.contains("action=\"/logout\"")
    }
}

test "login redirects to AuthKit and keeps the state in a cookie" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        let answer = http.call(.Get, "/login")
        let state = state()?
        assert answer.status == 303
        assert location(answer) == "https://api.workos.com/user_management/authorize?response_type=code&client_id=client_123&redirect_uri=http%3A%2F%2Flocalhost%3A8000%2Fcallback&provider=authkit&state=$state"
        assert answer.headers.contains("Set-Cookie: authkit_state=$state; Path=/; Max-Age=600; SameSite=Lax; HttpOnly")
    }
}

test "register opens AuthKit on the sign-up screen" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        assert location(http.call(.Get, "/register")).ends_with("&screen_hint=sign-up")
    }
}

test "a callback with the wrong state never reaches WorkOS" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        assert http.call(.Get, "/callback?code=code_1&state=evil", "Cookie: authkit_state=good").status == 400
        assert http.call(.Get, "/callback?code=code_1&state=good").status == 400
        assert http.call(.Get, "/callback?code=code_1&state=", "Cookie: authkit_state=").status == 400
        assert http.ClientStubCtrl.request_count() == 0
    }
}

test "a callback exchanges the code and starts a session" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        http.ClientStubCtrl.on_post(AUTHENTICATE, 200, authenticated(300, "refresh_1"))
        let state = state()?
        let answer = http.call(.Get, "/callback?code=code_1&state=$state", "Cookie: authkit_state=$state")
        assert answer.status == 303
        assert location(answer) == "/dashboard"
        assert answer.headers.contains("Set-Cookie: authkit_session=$state; Path=/; SameSite=Lax; HttpOnly")
        assert answer.headers.contains("Set-Cookie: authkit_state=; Path=/; Max-Age=0")
        assert !answer.headers.contains("refresh_1")
        assert sent(0) == "{\"client_id\":\"client_123\",\"client_secret\":\"sk_test_123\",\"grant_type\":\"authorization_code\",\"code\":\"code_1\"}"
        assert body(http.call(.Get, "/dashboard", "Cookie: authkit_session=$state")).contains("ada@lovelace.dev")
    }
}

test "the dashboard shows the WorkOS user and session, and no tokens" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        save_session(300)
        let page = body(http.call(.Get, "/dashboard", SIGNED_IN))
        assert page.contains("user_1")
        assert page.contains("session_1")
        assert !page.contains("refresh_1")
        assert !page.contains(token(300))
    }
}

test "a code WorkOS refuses doesn't start a session" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        http.ClientStubCtrl.on_post(AUTHENTICATE, 400, "{\"error\":\"invalid_grant\"}")
        let answer = http.call(.Get, "/callback?code=used&state=good", "Cookie: authkit_state=good")
        assert answer.status == 502
        assert !answer.headers.contains("authkit_session")
    }
}

test "cancelling at AuthKit goes home" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        let answer = http.call(.Get, "/callback?error=access_denied&state=good", "Cookie: authkit_state=good")
        assert location(answer) == "/"
        assert http.ClientStubCtrl.request_count() == 0
    }
}

test "the dashboard sends guests to login" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        assert location(http.call(.Get, "/dashboard")) == "/login"
        assert location(http.call(.Get, "/dashboard", "Cookie: authkit_session=guess")) == "/login"
    }
}

test "a live access token makes no calls and an expired one is refreshed once" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        http.ClientStubCtrl.on_post(AUTHENTICATE, 200, authenticated(900, "refresh_2"))
        save_session(300)
        assert http.call(.Get, "/dashboard", SIGNED_IN).status == 200
        assert http.ClientStubCtrl.request_count() == 0

        std.sys.Clock.Test.advance(std.time.seconds(301))
        assert http.call(.Get, "/dashboard", SIGNED_IN).status == 200
        assert sent(0) == "{\"client_id\":\"client_123\",\"client_secret\":\"sk_test_123\",\"grant_type\":\"refresh_token\",\"refresh_token\":\"refresh_1\"}"
        assert http.call(.Get, "/dashboard", SIGNED_IN).status == 200
        assert http.ClientStubCtrl.request_count() == 1

        // The next refresh uses the rotated token.
        std.sys.Clock.Test.advance(std.time.seconds(600))
        let _ = http.call(.Get, "/dashboard", SIGNED_IN)
        assert sent(1).contains("\"refresh_token\":\"refresh_2\"")
    }
}

test "a failed refresh logs the user out" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        http.ClientStubCtrl.on_post(AUTHENTICATE, 400, "{\"error\":\"invalid_grant\",\"error_description\":\"Session has already ended.\"}")
        save_session(300)
        std.sys.Clock.Test.advance(std.time.seconds(300))
        let answer = http.call(.Get, "/dashboard", SIGNED_IN)
        assert location(answer) == "/"
        assert answer.headers.contains("Set-Cookie: authkit_session=; Path=/; Max-Age=0")
        assert location(http.call(.Get, "/dashboard", SIGNED_IN)) == "/login"
    }
}

test "logout clears the session and ends it at AuthKit" {
    provide { Offline, http.Client.Stub(.empty()), Web(test_workos()) } {
        save_session(300)
        let answer = http.call(.Post, "/logout", SIGNED_IN)
        assert answer.status == 303
        assert location(answer) == "https://api.workos.com/user_management/sessions/logout?session_id=session_1"
        assert answer.headers.contains("Set-Cookie: authkit_session=; Path=/; Max-Age=0")
        assert location(http.call(.Get, "/dashboard", SIGNED_IN)) == "/login"
        assert http.call(.Get, "/logout", SIGNED_IN).status == 405
    }
}

test "cookies are Secure when the app is served over HTTPS" {
    let workos = WorkOS { redirect_url: "https://app.test/callback", ..test_workos() }
    provide { Offline, http.Client.Stub(.empty()), Web(move workos) } {
        assert http.call(.Get, "/login").headers.contains("; Secure")
    }
}

test "settings come from the environment and name what's missing" {
    provide { std.sys.Env.Test } {
        assert (try WorkOS.from_env()).err() == .Some(MissingEnv { name: "WORKOS_CLIENT_ID" })
        std.sys.Env.TestControl.set("WORKOS_CLIENT_ID", "client_123")
        std.sys.Env.TestControl.set("WORKOS_API_KEY", "sk_test_123")
        assert WorkOS.from_env()?.redirect_url == "http://localhost:8000/callback"
    }
}
```

## 9. Verify

```sh
blood check && blood test
set -a; . ./.env; set +a
blood run
```

Open http://localhost:8000, click **Log in**, and sign in on AuthKit. Confirm you land on the dashboard, then log out and confirm you land back on the home page.

## Gotchas

- **Logout ends on `app-homepage-url-not-found`:** the environment has no sign-out URI. Add one (step 1). Older guides set an app homepage URL instead. That still works, but WorkOS has deprecated it.
- **`return_to` on logout is ignored** unless that exact URL is a registered sign-out URI.
- **`@example.com` emails leave AuthKit's sign-in page:** temporary environments route `example.com` to a test SSO connection. Use another domain.
- **Sign-up asks for an emailed code.** Use an address you can read. WorkOS never sends mail to `.test` addresses; for those, get the code from `GET /user_management/email_verification/{id}`, with the ID from `GET /events?events=email_verification.created`.
- **AuthKit rejects the redirect URI:** it must match `WORKOS_REDIRECT_URL` exactly, including port and path.
- **`workos config …` commands fail with an API key:** they need a dashboard login. Use the API calls in step 1.
- **There's no `id_token`:** the authenticate response has the user inline.
- **The access token's signature isn't checked.** `pkg/jwt` has no RS256, which AuthKit signs with. Reading the claims is only safe here because the token comes straight from WorkOS over TLS and never leaves the server. Don't use `Claims.read` on a token from a browser or another service.
- **Restarting the app signs everyone out.** Sessions are in memory.
- **`std.url.push_query` adds no `?` or `&`.** `url` in `workos.blood` adds them.
- **No proxy support:** Blood's HTTP client connects directly, so the callback fails on networks that require an HTTP proxy.
- **Any failed refresh logs the user out,** including a network error. WorkOS recommends signing out only on `400 invalid_grant` and retrying the rest. Do that in a real app: https://workos.com/docs/authkit/session-resilience
- **`http.serve(8000)` listens on 127.0.0.1 only.** Deploying needs an explicit bind address and HTTPS in front.
````

</details>

No WorkOS account? You don't need one to try it. `npx workos profile provision` creates a temporary environment.

## How it works

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as Blood app
    participant W as WorkOS AuthKit
    B->>A: GET /login
    A-->>B: redirect to AuthKit (state in a cookie)
    B->>W: sign in (password, SSO, passkey…)
    W-->>B: redirect to /callback?code=…&state=…
    B->>A: GET /callback
    A->>W: POST /user_management/authenticate (code + API key)
    W-->>A: user, access token, refresh token
    A-->>B: session ID cookie, redirect to /dashboard
    Note over A,W: On /dashboard: refresh an expired token,<br/>or log out if the AuthKit session has ended
```

| Route | What it does |
| --- | --- |
| `GET /` | Public home page: sign in and sign up, or a link to the dashboard and a logout button |
| `GET /login` | Redirects to AuthKit with a random `state` saved in a cookie |
| `GET /register` | Redirects to AuthKit's sign-up screen (`screen_hint=sign-up`) |
| `GET /callback` | Checks the state, exchanges the code, starts a session |
| `GET /dashboard` | Protected. Shows the WorkOS user and session. Refreshes an expired access token, or logs out if that fails |
| `POST /logout` | Ends the local session, then the AuthKit session |

Tokens stay in server memory. The browser only gets a random session ID in an `HttpOnly` cookie.

## What AuthKit adds

AuthKit brings the features below, set up in the WorkOS dashboard. The sign-in methods need no code changes here. Directory Sync, organizations, and RBAC need app code to act on them.

| | |
| --- | --- |
| Sign in | Email + password (with breached-password checks and email verification), Magic Auth email codes, passkeys |
| Social | Google, Microsoft, GitHub, Apple, GitLab, LinkedIn, Slack, Salesforce, Vercel, Intuit, Xero |
| Security | MFA (authenticator app), Radar bot and brute-force protection, user impersonation |
| Enterprise | SAML/OIDC SSO routed by email domain, Directory Sync (SCIM), organizations, RBAC |

This repo tested email + password end to end. See the [AuthKit docs](https://workos.com/docs/authkit) for each method's setup.

## Run this demo

Install Blood 0.0.19 (macOS or Linux):

```sh
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh && sh install.sh --version 0.0.19
export PATH="$HOME/.blood/bin:$PATH"
```

Get the code, its `http` dependency and a WorkOS environment. The `npx` command needs Node.js:

```sh
git clone https://github.com/amandamartin-dev/blood-authkit && cd blood-authkit
blood pkg fetch
cp .env.example .env
npx workos profile provision --json   # or use keys from your WorkOS dashboard
# put WORKOS_CLIENT_ID and WORKOS_API_KEY in .env, then load it:
set -a; . ./.env; set +a
```

Tell WorkOS where to send people after login and after logout:

```sh
curl -X POST https://api.workos.com/user_management/redirect_uris \
  -H "Authorization: Bearer $WORKOS_API_KEY" -H "Content-Type: application/json" \
  -d '{"uri": "http://localhost:8000/callback"}'

curl -X POST https://api.workos.com/user_management/logout_uris \
  -H "Authorization: Bearer $WORKOS_API_KEY" -H "Content-Type: application/json" \
  -d '{"uri": "http://localhost:8000"}'
```

Run it, open http://localhost:8000, and click **new blood? sign up**. AuthKit emails a code, so use an address you can read:

```sh
blood run
```

Run the tests (16 tests, no network, no WorkOS account):

```sh
blood test
```

Run the same flow against real WorkOS in a real browser. It takes about 6 minutes, because it waits for a token to expire, and it needs port 8000 free. It creates users in the environment in your `.env` keys if they're loaded, so use a sandbox. Otherwise it makes a temporary one:

```sh
npm install --no-save --prefix e2e playwright && npx --prefix e2e playwright install chromium
node e2e/e2e.cjs
```

## Where things are

- [`workos.blood`](workos.blood): the authorize and logout URLs, the code exchange, the refresh, and the token claims
- [`sessions.blood`](sessions.blood): signed-in sessions, in memory behind a random ID
- [`app.blood`](app.blood): the routes and cookies
- [`pages.blood`](pages.blood): the blood bag, the donor card, and the rest of the look. Nothing about login is in here, so swap it for your own
- [`main.blood`](main.blood): reads the settings and serves on port 8000
- [`app_tests.blood`](app_tests.blood): the whole flow with the network, clock, and randomness replaced
- [`pages_tests.blood`](pages_tests.blood): what the pages show, and that an email address can't inject markup
- [`e2e/e2e.cjs`](e2e/e2e.cjs): the whole flow against real WorkOS
- [`skills/blood-authkit/SKILL.md`](skills/blood-authkit/SKILL.md): the agent skill above
- [`notes/FRICTION_LOG.md`](notes/FRICTION_LOG.md): what got in the way, with workarounds

## Gotchas

- **Logout lands on `app-homepage-url-not-found`.** Add a sign-out URI (the second `curl` above). It replaces the app homepage URL, which WorkOS has deprecated.
- **`@example.com` emails leave AuthKit's sign-in page.** Temporary environments route `example.com` to a test SSO connection. Use another domain.
- **`workos config …` commands want a dashboard login.** Use the API calls above instead.
- **Blood doesn't read `.env` files.** Load it in every new shell with `set -a; . ./.env; set +a`.
- **The access token's signature isn't checked,** because Blood's JWT package has no RS256. That's only safe because the token comes straight from WorkOS and never leaves the server.
- **Restarting the app signs everyone out.** Sessions are in memory.
- **Blood's HTTP client has no proxy support.** On a network that requires one, the callback fails.

Details in the [friction log](notes/FRICTION_LOG.md).

## Using Laravel?

chan's demos have the same idea and the same `.env` keys: [Laravel for Go](https://github.com/chantastic/laravel-go-authkit) and [Laravel for Rust](https://github.com/chantastic/laravel-rust-authkit).

## Links

- [Blood](https://github.com/anomalyco/blood)
- [AuthKit docs](https://workos.com/docs/authkit)
- [WorkOS user management API](https://workos.com/docs/reference/authkit)

[MIT](LICENSE)
