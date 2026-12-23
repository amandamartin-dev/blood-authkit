import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {generateKeyPair, SignJWT} from 'jose'
import {verifyToken} from './verify-token.mjs'

const {privateKey, publicKey} = await generateKeyPair('RS256')
const clientId = 'client_demo'
const issuer = 'https://issuer.test/client_demo'
const metadata = async () => ({issuer, keys:publicKey})
const now = Math.floor(Date.now()/1000)
const identity = {sub:'user_demo', sid:'session_demo', iat:now, exp:now+300}
const sign = (changes={}, key=privateKey) =>
  new SignJWT({...identity, iss:issuer, client_id:clientId, ...changes})
    .setProtectedHeader({alg:'RS256'}).sign(key)

test('only verified identity and lifetime cross the pipe', async () => {
  const token = await sign({extra:'drop this'})
  assert.deepEqual(await verifyToken(token, clientId, metadata), identity)
})

test('reject a signature made with a different signing key', async () => {
  const other = await generateKeyPair('RS256')
  await assert.rejects(verifyToken(await sign({},other.privateKey),clientId,metadata))
})

for (const [name, changes] of Object.entries({
  'wrong issuer':{iss:'https://other.test'},
  'wrong application':{client_id:'client_other'},
  'missing client':{client_id:undefined},
  'expired token':{iat:now-300,exp:now-1},
  'missing expiry':{exp:undefined},
  'missing session':{sid:undefined},
  'empty user':{sub:''},
  'future issuance':{iat:now+120},
  'not yet valid':{nbf:now+120}
})) {
  test('reject ' + name, async () => {
    await assert.rejects(verifyToken(await sign(changes), clientId, metadata))
  })
}

test('no fallback when verification is unavailable', async () => {
  const token = await sign()
  await assert.rejects(verifyToken(token, clientId, async () => {throw Error('offline')}))
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('verify-token.mjs',import.meta.url)), 'invalid'], {
    input:token, env:{}, encoding:'utf8', timeout:5000
  })
  assert.equal(result.status,1)
  assert.equal(result.stdout,'')
  assert.equal(result.stderr,'')
})
