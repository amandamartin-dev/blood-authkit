// Node 22+. WorkOS CLI output contains credentials.
import {spawnSync} from 'node:child_process'
import {lstatSync, readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseEnv} from 'node:util'

const origin = 'http://localhost:8000'
const callback = origin + '/callback'
const marker = '# Created by blood-authkit for a temporary WorkOS environment\n'
class SetupError extends Error {}
const fail = code => { throw new SetupError(code) }
const output = data => console.log(JSON.stringify(data))
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith('WORKOS_') && !['NODE_DEBUG','NODE_DEBUG_NATIVE'].includes(key)))

function command(program, args, code, env = cleanEnv) {
  const result = spawnSync(program, args, {
    env, encoding: 'utf8', timeout: 180000, stdio: ['ignore','pipe','pipe']
  })
  if (result.status !== 0) fail(code)
  return result.stdout
}

function validate(id, key) {
  if (typeof id !== 'string' || typeof key !== 'string') fail('invalid_credentials_format')
  if (!/^client_[a-zA-Z0-9_-]+$/.test(id ?? '') || !/^sk_[a-zA-Z0-9_-]+$/.test(key ?? ''))
    fail('invalid_credentials_format')
  if (key.startsWith('sk_live')) fail('sandbox_only')
  return {WORKOS_CLIENT_ID:id, WORKOS_API_KEY:key, WORKOS_REDIRECT_URL:callback}
}

export function fromCLI(stdout) {
  let json
  try { json = JSON.parse(stdout) } catch { fail('invalid_provision_json') }
  const data = json?.data ?? json
  return validate(data?.clientId ?? data?.client_id ?? data?.WORKOS_CLIENT_ID,
    data?.apiKey ?? data?.api_key ?? data?.WORKOS_API_KEY)
}

function provision() {
  // Isolate the CLI profile so it cannot switch an agent's active workspace.
  const home = mkdtempSync(join(tmpdir(), 'blood-authkit-'))
  try {
    return fromCLI(command('npx', ['--yes','workos@0.24.0','profile','provision','--json'],
      'provision_failed', {...cleanEnv, HOME:home, XDG_CONFIG_HOME:home, CI:'1'}))
  } finally { rmSync(home, {recursive:true, force:true}) }
}

export function credentials(existing, create = provision) {
  const stat = lstatSync('.env', {throwIfNoEntry:false})
  if (stat) {
    if (!stat.isFile()) fail('unsafe_env_path')
    const text = readFileSync('.env','utf8')
    if (!existing && !text.startsWith(marker)) fail('existing_env_preserved')
    const cfg = parseEnv(text)
    if (cfg.WORKOS_REDIRECT_URL && cfg.WORKOS_REDIRECT_URL !== callback)
      fail('unexpected_redirect_url')
    return validate(cfg.WORKOS_CLIENT_ID, cfg.WORKOS_API_KEY)
  }
  if (existing) fail('missing_env')
  const env = create()
  // Save first so a retry after a partial registration reuses the same sandbox.
  writeFileSync('.env', marker + Object.entries(env).map(([k,v])=>k+'='+v+'\n').join(''),
    {flag:'wx', mode:0o600})
  return env
}

export async function register(env, readOnly, request = fetch) {
  const headers = {Authorization:'Bearer '+env.WORKOS_API_KEY, 'Content-Type':'application/json'}
  for (const [kind,uri] of [['redirect_uris',callback],['logout_uris',origin]]) {
    const base = 'https://api.workos.com/user_management/' + kind
    async function call(url,options) {
      try {
        const r = await request(url,{headers,redirect:'error',signal:AbortSignal.timeout(15000),...options})
        if (!r.ok) fail(kind + '_http_' + r.status)
        return await r.json()
      } catch (err) {
        if (err instanceof SetupError) throw err
        fail(kind + '_unavailable')
      }
    }
    let after
    const seen = new Set()
    let found = false
    do {
      const url = new URL(base)
      if (after) url.searchParams.set('after',after)
      const page = await call(url,{method:'GET'})
      if (!Array.isArray(page?.data)) fail(kind + '_invalid_response')
      found = page.data.some(item => item.uri === uri &&
        (kind !== 'logout_uris' || item.default !== false))
      if (!found && kind === 'logout_uris' && page.data.some(item => item.uri === uri))
        fail('logout_uri_not_default')
      after = page.list_metadata?.after
      if (seen.has(after)) fail(kind + '_pagination')
      seen.add(after)
    } while (!found && after)
    if (found) continue
    if (readOnly) fail(kind + '_missing')
    const result = await call(base,{method:'POST',body:JSON.stringify({uri})})
    if (result?.uri !== uri) fail(kind + '_unverified')
  }
}

async function main(flags) {
  const verify = flags.includes('--verify') || flags.includes('--full')
  if (flags.some(f=>!['--run','--check','--verify','--full','--existing'].includes(f)) ||
      ((flags.includes('--check') || verify) && flags.length !== 1))
    fail('usage_check_verify_full_or_existing_run')
  if (parseInt(process.versions.node) < 22) fail('node_22_required')
  if (!/\b0\.0\.19\b/.test(command('blood',['--version'],'blood_missing'))) fail('blood_0_0_19_required')
  command('blood',['pkg','fetch'],'fetch_failed')
  command('blood',['check'],'check_failed')
  command('blood',['test'],'tests_failed')
  if (flags.includes('--check')) return output({ok:true,checks:'passed',workos:'skipped'})
  command('git',['check-ignore','-q','--','.env'],'env_must_be_ignored_and_untracked')
  const existing = flags.includes('--existing')
  const saved = lstatSync('.env',{throwIfNoEntry:false}) ? credentials(existing) : null
  if (verify || flags.includes('--run')) {
    command('npm',['ci','--prefix','scripts','--ignore-scripts','--no-audit','--no-fund'],'verifier_install_failed')
  }
  if (verify) {
    command('npm',['install','--prefix','e2e','--no-save','--no-package-lock','playwright@1.62.1'],'playwright_install_failed')
    if (!process.env.BROWSER_CHANNEL)
      command(process.execPath,['e2e/node_modules/playwright/cli.js','install','chromium'],'chromium_install_failed')
  }
  const env = saved ?? credentials(existing)
  await register(env,existing)
  if (verify) {
    const mode = flags.includes('--full') ? 'full' : 'quick'
    const run = spawnSync(process.execPath,['e2e/e2e.cjs',mode], {
      env:cleanEnv, stdio:['ignore',2,2], timeout:mode==='full' ? 660000 : 240000
    })
    if (run.status !== 0) fail('browser_test_failed')
    return output({ok:true, checks:'passed', browser:mode, signup:'automated', server:'stopped'})
  }
  output({ok:true,checks:'passed',environment:existing?'existing':'temporary',configured:true,
    url:origin, next:flags.includes('--run')?'starting':'./setup.sh '+(existing?'--existing ':'')+'--run'})
  if (flags.includes('--run')) {
    const proc = spawnSync('blood',['run'],{env:{...cleanEnv,...env,AUTHKIT_NODE:process.execPath},stdio:'inherit'})
    process.exitCode = proc.status ?? 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(err => {
    output({ok:false,error:err instanceof SetupError ? err.message : 'local_setup_failed'})
    process.exitCode = 1
  })
}
