import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { after, before, test } from 'node:test'
import { setTracingDisabled } from '@openai/agents'

// Without KEIKI_SIGNING_SECRET the server checks Keiki's Ed25519 platform signature
// against Keiki's published keys. Here a local JWKS stands in for those keys.
setTracingDisabled(true)
delete process.env.KEIKI_SIGNING_SECRET

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
let jwks: Server

before(async () => {
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key', use: 'sig', alg: 'EdDSA' }
  jwks = createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] })))
  await new Promise<void>(resolve => jwks.listen(0, resolve))
  const address = jwks.address()
  process.env.KEIKI_TURN_KEYS_URL = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/keys`
})
after(() => jwks.close())

function signed(payload: object, { turnToken = 'turn-token-1', key = privateKey } = {}) {
  const body = JSON.stringify(payload)
  const t = Math.floor(Date.now() / 1000)
  const signature = sign(null, Buffer.from(`${t}.${turnToken}.${body}`), key).toString('base64url')
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'keiki-turn-token': turnToken,
      'keiki-signature-ed25519': `t=${t},kid=test-key,v1=${signature}`,
    },
  }
}

// A cancellation for an unknown turn exercises verification without starting a model run.
// Keiki signs cancellations with an empty turn token.
const cancellation = { type: 'keiki.turn.cancelled', turnId: 'turn_1', agentId: 'agent_1', conversationId: 'conv_1' }

test('accepts a request signed with Keiki’s platform key', async () => {
  const { app } = await import('../src/app.ts')
  const res = await app.request('/keiki/turn', { method: 'POST', ...signed(cancellation, { turnToken: '' }) })
  assert.equal(res.status, 202)
})

test('rejects a platform signature from another key', async () => {
  const { app } = await import('../src/app.ts')
  const other = generateKeyPairSync('ed25519').privateKey
  const res = await app.request('/keiki/turn', { method: 'POST', ...signed(cancellation, { key: other }) })
  assert.equal(res.status, 401)
})

test('rejects a platform signature when the turn token was swapped', async () => {
  const { app } = await import('../src/app.ts')
  const request = signed(cancellation)
  request.headers['keiki-turn-token'] = 'stolen-token'
  const res = await app.request('/keiki/turn', { method: 'POST', ...request })
  assert.equal(res.status, 401)
})

test('rejects a turn for another agent when KEIKI_AGENT_ID is set', async () => {
  const { app } = await import('../src/app.ts')
  process.env.KEIKI_AGENT_ID = 'agent_mine'
  try {
    const res = await app.request('/keiki/turn', { method: 'POST', ...signed(cancellation, { turnToken: '' }) })
    assert.equal(res.status, 401)
    assert.deepEqual(await res.json(), { error: 'unknown_agent' })
    const mine = await app.request('/keiki/turn', { method: 'POST', ...signed({ ...cancellation, agentId: 'agent_mine' }, { turnToken: '' }) })
    assert.equal(mine.status, 202)
  } finally {
    delete process.env.KEIKI_AGENT_ID
  }
})

test('rejects an oversized body before reading it', async () => {
  const { app } = await import('../src/app.ts')
  const res = await app.request('/keiki/turn', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(6 * 1024 * 1024) }),
  })
  assert.equal(res.status, 413)
})
