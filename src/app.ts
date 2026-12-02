import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { keikiTurn } from './keiki.ts'

export const app = new Hono()

app.get('/', c => c.text('OpenAI Agents SDK agent for iMessage. Keiki sends turns to POST /keiki/turn.'))
// Turns carry text and attachment links, not files, so a few megabytes is plenty.
app.post('/keiki/turn', bodyLimit({ maxSize: 5 * 1024 * 1024 }), c => keikiTurn(c.req.raw))
