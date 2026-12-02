import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { after, before, beforeEach, describe, test } from 'node:test'
import { type Model, type ModelRequest, type ModelResponse, setTracingDisabled, Usage } from '@openai/agents'
import type { KeikiTurn } from '@onkeiki/channels'
import { agent, returnsAgent } from '../src/agent.ts'
import { app } from '../src/app.ts'

setTracingDisabled(true)
const SECRET = 'test-signing-secret'
process.env.KEIKI_SIGNING_SECRET = SECRET

// A fake Keiki turn API that records every call the starter makes.
type Call = { path: string; headers: Record<string, string | string[] | undefined>; body: any }
let calls: Call[] = []
let keiki: Server
let turnBase = ''

before(async () => {
  keiki = createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => (raw += chunk))
    req.on('end', () => {
      calls.push({ path: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : undefined })
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
    })
  })
  await new Promise<void>(resolve => keiki.listen(0, resolve))
  const address = keiki.address()
  turnBase = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/v1/turns`
})
after(() => keiki.close())
beforeEach(() => (calls = []))

// A scripted model: each step returns the next output, so tests control tool calls and replies.
type Step = (request: ModelRequest) => Promise<ModelResponse['output']> | ModelResponse['output']
const requests: ModelRequest[] = []
function scripted(steps: Step[]): Model {
  let index = 0
  return {
    async getResponse(request) {
      requests.push(request)
      const step = steps[index++]
      if (!step) throw new Error('model called more times than scripted')
      return { output: await step(request), usage: new Usage({ requests: 1, inputTokens: 10, outputTokens: 5 }) }
    },
    // biome-ignore lint: streaming is not used by the starter
    async *getStreamedResponse() {
      throw new Error('not used')
    },
  }
}
const say = (text: string): ModelResponse['output'] => [
  { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] },
]
const callTool = (name: string, args: object): ModelResponse['output'] => [
  { type: 'function_call', callId: `call_${name}`, name, arguments: JSON.stringify(args), status: 'completed' },
]
function useModel(model: Model) {
  requests.length = 0
  agent.model = model
  returnsAgent.model = model
}

function makeTurn(overrides: Partial<KeikiTurn> = {}): KeikiTurn {
  const turnId = overrides.turnId ?? `turn_${Math.random().toString(36).slice(2)}`
  return {
    type: 'keiki.turn',
    version: 1,
    turnId,
    agentId: 'agent_1',
    conversationId: 'conv_1',
    heldBack: false,
    silent: false,
    quietLoop: false,
    channel: { channel: 'imessage' },
    messages: [{ messageId: 'msg_1', text: 'Where is my order A1001?' }],
    history: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'Hey! How can I help?' },
    ],
    context: {},
    instructions: 'The contact is called Sam.',
    keiki: { apiBase: 'http://127.0.0.1/v1', turnUrl: `${turnBase}/${turnId}`, mcpUrl: 'http://127.0.0.1/mcp' },
    deadline: new Date(Date.now() + 60_000).toISOString(),
    ...overrides,
  } as KeikiTurn
}

function post(payload: object, { secret = SECRET, signed = true } = {}) {
  const body = JSON.stringify(payload)
  const t = Math.floor(Date.now() / 1000)
  const headers: Record<string, string> = { 'content-type': 'application/json', 'keiki-turn-token': 'turn-token-1' }
  if ('turnId' in payload) headers['keiki-turn-id'] = String(payload.turnId)
  if (signed) headers['keiki-signature'] = `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`
  return app.request('/keiki/turn', { method: 'POST', body, headers })
}

async function waitForComplete(turnId: string) {
  for (let i = 0; i < 200; i++) {
    const done = calls.find(call => call.path === `/v1/turns/${turnId}/complete`)
    if (done) return done
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('turn never completed')
}
const pathsFor = (turnId: string) => calls.map(call => call.path.replace(`/v1/turns/${turnId}`, ''))

describe('POST /keiki/turn', () => {
  test('rejects an unsigned request', async () => {
    const res = await post(makeTurn(), { signed: false })
    assert.equal(res.status, 401)
    assert.equal(calls.length, 0)
  })

  test('rejects a request signed with the wrong secret', async () => {
    const res = await post(makeTurn(), { secret: 'wrong' })
    assert.equal(res.status, 401)
    assert.deepEqual(await res.json(), { error: 'invalid_signature' })
  })

  test('answers a turn with a tool call and delivers the reply', async () => {
    useModel(
      scripted([
        () => callTool('lookup_order', { order_id: 'A1001' }),
        req => {
          const output = JSON.stringify(req.input)
          assert.match(output, /Trail running shoes/)
          return say('Your trail running shoes shipped and arrive Thursday.')
        },
      ]),
    )
    const turn = makeTurn()
    const res = await post(turn)
    assert.equal(res.status, 202)

    const complete = await waitForComplete(turn.turnId)
    assert.deepEqual(pathsFor(turn.turnId), ['/typing', '/messages', '/complete'])

    const message = calls.find(call => call.path.endsWith('/messages'))!
    assert.equal(message.body.text, 'Your trail running shoes shipped and arrive Thursday.')
    assert.equal(message.body.idempotencyKey, `${turn.turnId}:reply`)
    assert.equal(message.headers.authorization, 'Bearer turn-token-1')

    assert.equal(complete.body.status, 'completed')
    assert.equal(complete.body.usage.tokensIn, 20)
    assert.equal(complete.body.usage.tokensOut, 10)
  })

  test("passes Keiki's history, new messages and instructions to the model", async () => {
    useModel(scripted([() => say('ok')]))
    const turn = makeTurn()
    await post(turn)
    await waitForComplete(turn.turnId)

    const [request] = requests
    assert.match(String(request!.systemInstructions), /The contact is called Sam\./)
    const input = request!.input as Array<{ role: string; content: unknown }>
    assert.deepEqual(input.map(item => item.role), ['user', 'assistant', 'user'])
    assert.match(JSON.stringify(input.at(-1)), /Where is my order A1001\?/)
  })

  test('hands returns to the Returns agent, which starts the return', async () => {
    useModel(
      scripted([
        () => callTool('transfer_to_Returns', {}),
        () => callTool('start_return', { order_id: 'A1002', reason: 'too small' }),
        req => {
          assert.match(JSON.stringify(req.input), /R-A1002/)
          return say('Return started. Your label: https://example.com/returns/R-A1002.pdf')
        },
      ]),
    )
    const turn = makeTurn({ messages: [{ messageId: 'm', text: 'I want to return A1002, too small' }] })
    await post(turn)
    const complete = await waitForComplete(turn.turnId)
    assert.equal(complete.body.status, 'completed')
    assert.match(String(requests[1]!.systemInstructions), /You handle returns/)
    assert.match(calls.find(call => call.path.endsWith('/messages'))!.body.text, /R-A1002/)
  })

  test('completes the turn as failed when the model errors, without sending a message', async () => {
    useModel(
      scripted([
        () => {
          throw new Error('model_down')
        },
      ]),
    )
    const turn = makeTurn()
    await post(turn)
    const complete = await waitForComplete(turn.turnId)
    assert.deepEqual(pathsFor(turn.turnId), ['/typing', '/complete'])
    assert.equal(complete.body.status, 'failed')
    assert.match(complete.body.error, /model_down/)
  })

  test('stops the run when Keiki cancels the turn', async () => {
    useModel(
      scripted([
        req =>
          new Promise((_, reject) => {
            req.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ]),
    )
    const turn = makeTurn()
    await post(turn)
    await new Promise(resolve => setTimeout(resolve, 50))
    const cancel = await post({ type: 'keiki.turn.cancelled', turnId: turn.turnId, agentId: 'agent_1', conversationId: 'conv_1' })
    assert.equal(cancel.status, 202)

    const complete = await waitForComplete(turn.turnId)
    assert.equal(complete.body.status, 'failed')
    assert.equal(complete.body.error, 'cancelled')
    assert.ok(!pathsFor(turn.turnId).includes('/messages'))
  })

  test('runs a silent turn without typing or replying', async () => {
    useModel(scripted([() => say('should not be sent')]))
    const turn = makeTurn({ silent: true })
    await post(turn)
    const complete = await waitForComplete(turn.turnId)
    assert.deepEqual(pathsFor(turn.turnId), ['/complete'])
    assert.equal(complete.body.status, 'completed')
  })

  test('runs a turn delivered twice only once', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => (release = resolve))
    useModel(scripted([async () => (await gate, say('once'))]))
    const turn = makeTurn()
    assert.equal((await post(turn)).status, 202)
    assert.equal((await post(turn)).status, 202)
    release()
    await waitForComplete(turn.turnId)
    assert.equal(requests.length, 1)
    assert.equal(calls.filter(call => call.path.endsWith('/messages')).length, 1)
  })
})
