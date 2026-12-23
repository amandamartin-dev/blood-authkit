// ./setup.sh --verify drives hosted signup, verification, forced refresh and logout.
// ./setup.sh --full also checks real expiry and revocation. Use only the demo sandbox.
const { spawn } = require('child_process')
const path = require('path'), crypto = require('crypto'), net = require('net')
const { chromium } = require('playwright')
const APP = 'http://localhost:8000', REPO = path.join(__dirname, '..')
const sleep = ms => new Promise(r => setTimeout(r, ms))
let failed = 0, log = ''
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`); return ok }

async function main() {
  process.chdir(REPO)
  const { credentials } = await import('../scripts/setup.mjs')
  const { WORKOS_CLIENT_ID: id, WORKOS_API_KEY: key } = credentials(false, () => {
    throw new Error('Run ./setup.sh --verify first.')
  })
  const api = async (method, p, body) => {
    const r = await fetch('https://api.workos.com' + p, { method, redirect: 'error', signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    const text = await r.text()
    return { status: r.status, data: text ? JSON.parse(text) : {} }
  }
  const busy = await new Promise(r => { const s = net.connect(8000, '127.0.0.1'); s.on('connect', () => { s.destroy(); r(true) }); s.on('error', () => r(false)) })
  if (busy) throw new Error('Port 8000 is in use. Free it and run this again.')
  const app = spawn('blood', ['run'], { cwd: REPO, detached: true, env: { ...process.env, AUTHKIT_NODE:process.execPath, WORKOS_CLIENT_ID: id, WORKOS_API_KEY: key, WORKOS_REDIRECT_URL: `${APP}/callback` } })
  app.on('error', e => { log += e.message })
  for (const s of [app.stdout, app.stderr]) s.on('data', d => { log += d })
  const stop = () => { if (app.pid && app.exitCode === null) try { process.kill(-app.pid) } catch {} }
  process.on('exit', stop); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(1))
  let up = false
  for (let i = 0; i < 120 && !up && app.exitCode === null; i++) { await sleep(1000); up = await fetch(APP).then(r => r.ok, () => false) }
  if (!check('the app starts', up)) return

  const launch = () => chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  let browser = await launch(), watcher
  const email = `ada+${crypto.randomBytes(3).toString('hex')}@lovelace.test`, password = 'Bl-' + crypto.randomBytes(16).toString('base64url')
  const open = async (storageState, b = browser) => { const c = await b.newContext({ storageState }), p = await c.newPage(); p.setDefaultTimeout(15000); return [c, p] }
  // AuthKit clears a field that's filled before its page has finished loading, so wait for that first.
  const settled = p => p.waitForLoadState('networkidle')
  const fill = async (p, type, value) => { const box = p.locator(`input[type=${type}]:visible`).first(); await box.waitFor(); await settled(p); await box.fill(value); await p.locator('button[type=submit]:visible').first().click() }
  const onDashboard = async p => p.waitForURL(`${APP}/dashboard`, { timeout: 15000 }).then(async () => (await p.innerText('body')).includes(email), () => false)
  const why = () => log.includes('Sign-in failed') ? 'code exchange failed' : ''
  try {
    let [c, p] = await open()
    let challenge, state
    p.on('request', request => {
      const url = new URL(request.url())
      if (url.origin === 'https://api.workos.com' && url.pathname === '/user_management/authorize') {
        const q = url.searchParams
        if (q.get('code_challenge_method') === 'S256' && !q.has('code_verifier') && !q.has('client_secret')) {
          challenge = q.get('code_challenge')
          state = q.get('state')
        }
      }
    })
    await p.goto(APP); await p.click('text=sign up')
    const transaction = (await c.cookies(APP)).find(cookie => cookie.name === 'authkit_state')
    const [expected, verifier] = (transaction?.value ?? '').split('.')
    if (!check('signup binds state and S256 PKCE to the HttpOnly cookie',
      transaction?.httpOnly && transaction.sameSite === 'Lax' && state === expected &&
      verifier?.length === 64 && verifier !== state &&
      crypto.createHash('sha256').update(verifier).digest('base64url') === challenge)) return
    await fill(p, 'email', email); await fill(p, 'password', password)
    await p.waitForURL('**/email-verification**')
    // WorkOS never sends mail to .test addresses, so the code comes from the API.
    let found
    for (let i = 0; i < 15 && !found; i++) { await sleep(1000); found = ((await api('GET', '/events?events=email_verification.created&limit=20&order=desc')).data.data || []).map(e => e.data).find(d => d.email === email) }
    if (!check('verification event for this test user', !!found?.id)) return
    const { code } = (await api('GET', `/user_management/email_verification/${found.id}`)).data
    if (!check('verification code available through sandbox API', !!code)) return
    await settled(p); await p.locator('input:not([aria-hidden])').first().focus(); await p.keyboard.type(code, { delay: 60 })
    if (!check('sign-up reaches the dashboard: Blood exchanged the code with WorkOS', await onDashboard(p), why())) return
    check('the donor card shows the WorkOS user and session', /^user_/.test(await p.innerText('#uid')) && /^session_/.test(await p.innerText('#sid')))
    const cookies = await c.cookies(APP)
    check('the browser only holds a random session ID', cookies.length === 1 && /^[0-9a-f]{64}$/.test(cookies[0].value) && cookies[0].httpOnly && cookies[0].sameSite === 'Lax')
    await p.getByRole('button', { name: 'Refresh now' }).click()
    await p.locator('.slot svg').first().waitFor()
    check('refresh now stamps the card once', await p.locator('.slot svg').count() === 1)
    await p.reload()
    check('the stamp persists after reloading', await p.locator('.slot svg').count() === 1)
    await p.click('text=log out'); await p.waitForURL(`${APP}/`).catch(() => {})
    check('logout returns to the home page, signed out', p.url() === `${APP}/` && (await p.innerText('body')).includes('no blood is collected'))
    if (process.argv[2] === 'quick') return

    const login = async b => { const [c, p] = await open(undefined, b); await p.goto(`${APP}/dashboard`); await fill(p, 'email', email); await fill(p, 'password', password); return [c, p, await onDashboard(p)] }
    const user = (await api('GET', `/user_management/users?email=${encodeURIComponent(email)}`)).data.data[0].id
    const sessions = async () => ((await api('GET', `/user_management/users/${user}/sessions?limit=50`)).data.data || []).filter(s => s.status === 'active').map(s => s.id)
    // This dashboard stays open, so the page has to notice the expiry by itself.
    watcher = await launch()
    const [, watched, w] = await login(watcher)
    const [keepC, , a] = await login(), before = await sessions()
    const [goneC, , b] = await login(), added = (await sessions()).filter(s => !before.includes(s))
    check('logging in again works, three times', a && b && w)
    if (!check('revoke one session in WorkOS', added.length === 1 && (await api('POST', '/user_management/sessions/revoke', { session_id: added[0] })).status === 200)) return

    console.log('Waiting 5 minutes for the access tokens to expire...')
    // Close the browser for the wait and reopen it with the same cookies, so nothing idles.
    const cookiesOf = [await keepC.storageState(), await goneC.storageState()]
    await browser.close()
    await sleep(Number(process.env.WAIT_MS || 310000))
    check('an open dashboard refreshes itself and stamps the donor card', await watched.locator('.slot svg').count() === 1 && /^[45]:/.test(await watched.innerText('#left')))
    browser = await launch()
    const [, keep] = await open(cookiesOf[0]), [gone, revoked] = await open(cookiesOf[1])
    await keep.goto(`${APP}/dashboard`)
    const kept = await onDashboard(keep) && !log.includes('refresh failed')
    await revoked.goto(`${APP}/dashboard`)
    const out = check('a revoked session is logged out when its token expires', revoked.url() === `${APP}/` && !(await gone.cookies(APP)).some(k => k.name === 'authkit_session') && log.includes('refresh failed'))
    // The kept session is the older one, so if the revoked token had expired, this one had too.
    check('an expired token is refreshed', kept && out)
  } finally { await browser.close(); await watcher?.close(); stop() }
}
// Browser errors and raw server logs may contain callback URLs or private inputs.
main().catch(e => { failed++; console.log('FAIL', e.name, 'during browser verification') }).finally(() => {
  console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0)
})
