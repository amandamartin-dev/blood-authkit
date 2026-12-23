// One process per token exchange. No API key, token arguments, logs or disk cache.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {createRemoteJWKSet, jwtVerify} from 'jose'

async function discover(clientId) {
  if (!/^client_[A-Za-z0-9_-]+$/.test(clientId)) throw Error('Invalid client')
  const url = 'https://api.workos.com/user_management/' + clientId + '/.well-known/openid-configuration'
  const response = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(4500)})
  if (!response.ok) throw Error('Discovery unavailable')
  const {issuer, jwks_uri} = await response.json()
  // Only trust metadata retrieved directly from WorkOS, never token-supplied URLs.
  if (typeof issuer !== 'string' || new URL(issuer).protocol !== 'https:') throw Error('Invalid issuer')
  const keys = new URL(jwks_uri)
  if (keys.protocol !== 'https:') throw Error('Invalid JWKS URI')
  return {issuer, keys: createRemoteJWKSet(keys, {timeoutDuration: 4500})}
}

export async function verifyToken(token, clientId, metadata = discover) {
  const {issuer, keys} = await metadata(clientId)
  const {payload} = await jwtVerify(token, keys, {
    algorithms: ['RS256'], issuer,
    requiredClaims: ['sub', 'sid', 'iat', 'exp', 'client_id']
  })
  const {sub, sid, iat, exp} = payload
  if (payload.client_id !== clientId || typeof sub !== 'string' || !sub ||
      typeof sid !== 'string' || !sid || !Number.isSafeInteger(iat) ||
      !Number.isSafeInteger(exp) || exp <= iat || iat > Math.floor(Date.now()/1000) + 30) {
    throw Error('Invalid AuthKit claims')
  }
  return {sub, sid, iat, exp}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const claims = await verifyToken(readFileSync(0, 'utf8'), process.argv[2])
    process.stdout.write(JSON.stringify(claims))
  } catch {
    // Never log an exception that may contain JWT claims or the raw response.
    process.exitCode = 1
  }
}
