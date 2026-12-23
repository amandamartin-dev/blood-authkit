import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fromCLI, credentials, register} from './setup.mjs'

const cfg = fromCLI('{"clientId":"client_demo","apiKey":"sk_test_secret"}')
function temp(t) {
  const start = process.cwd(), dest = mkdtempSync(join(tmpdir(),'authkit-test-'))
  process.chdir(dest)
  t.after(()=>{ process.chdir(start); rmSync(dest,{recursive:true,force:true}) })
  return dest
}
test('accepts both CLI field conventions and rejects garbage and live keys',()=>{
  assert.deepEqual(fromCLI('{"data":{"client_id":"client_demo","api_key":"sk_test_secret"}}'),cfg)
  for(const input of ['bad sk_test_secret','{}','{"apiKey":"sk_live_x","clientId":"client_x"}'])
    assert.throws(()=>fromCLI(input),e=>!e.message.includes('sk_'))
})
test('writes a private .env once and resumes after interrupted setup',t=>{
  temp(t)
  assert.deepEqual(credentials(false,()=>cfg),cfg)
  assert.equal(statSync('.env').mode & 0o777,0o600)
  assert.deepEqual(credentials(false,()=>assert.fail()),cfg)
})
test('keeps user files intact and never sources shell expressions',t=>{
  temp(t)
  const raw = 'WORKOS_CLIENT_ID=client_demo\nWORKOS_API_KEY=sk_test_secret\nX=$(exit 1)'
  writeFileSync('.env',raw)
  assert.throws(()=>credentials(false),/existing_env_preserved/)
  assert.deepEqual(credentials(true),cfg)
  assert.equal(readFileSync('.env','utf8'),raw)
})
test('rejects .env symlinks before provisioning',t=>{
  temp(t)
  symlinkSync('missing','.env')
  assert.throws(()=>credentials(false),/unsafe_env_path/)
})
test('finds paginated redirects, only appends missing URIs, safely reruns',async()=>{
  const added=[]
  const request = async (url,opts)=>{
    const u = new URL(url)
    assert.equal(u.origin,'https://api.workos.com')
    assert.equal(opts.redirect,'error')
    assert.equal(opts.headers.Authorization,'Bearer '+cfg.WORKOS_API_KEY)
    if(opts.method==='POST'){
      added.push(JSON.parse(opts.body))
      return Response.json(added.at(-1))
    }
    if(u.pathname.endsWith('/logout_uris')) return Response.json({data:added})
    return Response.json(u.searchParams.has('after') ?
      {data:[{uri:cfg.WORKOS_REDIRECT_URL}]} : {data:[],list_metadata:{after:'next'}})
  }
  await register(cfg,false,request)
  await register(cfg,false,request)
  assert.deepEqual(added,[{uri:'http://localhost:8000'}])
})
test('existing sandbox is read only',async()=>{
  await assert.rejects(register(cfg,true,async (_,o)=>{
    assert.equal(o.method,'GET')
    return Response.json({data:[]})
  }),/redirect_uris_missing/)
})
test('does not leak secrets in network or status errors',async()=>{
  await assert.rejects(register(cfg,false,async()=>{throw Error(cfg.WORKOS_API_KEY)}),/^Error: redirect_uris_unavailable$/)
  await assert.rejects(register(cfg,false,async()=>new Response(cfg.WORKOS_API_KEY,{status:403})),/^Error: redirect_uris_http_403$/)
})
test('full setup command runs checks before provisioning and redacts CLI output',t=>{
  const dir=temp(t)
  const script=fileURLToPath(new URL('./setup.mjs',import.meta.url))
  const run=(...args)=>spawnSync(process.execPath,[script,...args],{
    encoding:'utf8',env:{...process.env,PATH:dir+':'+process.env.PATH,
      NODE_OPTIONS:'--import='+new URL('file://'+dir+'/stub.mjs').href}})
  const fake=(name,code)=>writeFileSync(name,'#!/bin/sh\n'+code+'\n',{mode:0o755})
  fake('blood','echo "$1" >> log; echo 0.0.19')
  fake('npx','echo provision >> log; echo \'{"clientId":"client_demo","apiKey":"sk_test_secret"}\'')
  writeFileSync('stub.mjs','globalThis.fetch=async (u,o)=>Response.json(o.body?JSON.parse(o.body):{data:[]})')
  assert.equal(run('--check').status,0)
  assert.equal(readFileSync('log','utf8'),'--version\npkg\ncheck\ntest\n')
  assert.match(run().stdout,/env_must_be_ignored_and_untracked/)
  spawnSync('git',['init','-q'])
  writeFileSync('.gitignore','.env\n')
  const result=run()
  assert.equal(result.status,0,result.stderr+result.stdout)
  assert.equal(JSON.parse(result.stdout).configured,true)
  assert.doesNotMatch(result.stdout+result.stderr,/sk_test_secret/)
  fake('npm','echo "$*" >> log')
  assert.equal(run('--run').status,0)
  assert.match(readFileSync('log','utf8'), /ci --prefix scripts --ignore-scripts/)
  mkdirSync('e2e/node_modules/playwright',{recursive:true})
  writeFileSync('e2e/node_modules/playwright/cli.js', "if (process.argv[2] !== 'install') process.exit(1)")
  writeFileSync('e2e/e2e.cjs', "require('fs').appendFileSync('log',process.argv[2]+'\\n')")
  for (const [flag,mode] of [['--verify','quick'],['--full','full']]) {
    const result=run(flag)
    assert.equal(result.status,0,result.stderr+result.stdout)
    assert.deepEqual(JSON.parse(result.stdout),{ok:true,checks:'passed',browser:mode,signup:'automated',server:'stopped'})
    assert.equal(readFileSync('log','utf8').trim().split('\n').at(-1),mode)
  }
  assert.notEqual(run('--verify','--existing').status,0)
  writeFileSync('e2e/e2e.cjs','process.exit(1)')
  assert.match(run('--verify').stdout,/browser_test_failed/)
  assert.equal(readFileSync('log','utf8').split('provision').length,2)
  spawnSync('git',['add','-f','.env'])
  assert.match(run().stdout,/env_must_be_ignored_and_untracked/)
})

test('existing sandbox must return to the demo after logout',async()=>{
  await assert.rejects(register(cfg,true,async url=>{
    const logout = url.pathname.endsWith('logout_uris')
    return Response.json({data:[{uri:logout?'http://localhost:8000':cfg.WORKOS_REDIRECT_URL,default:false}]})
  }),/logout_uri_not_default/)
})
