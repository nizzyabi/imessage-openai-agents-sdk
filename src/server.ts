import { serve } from '@hono/node-server'
import { app } from './app.ts'

const port = Number(process.env.PORT) || 3000
if (!process.env.KEIKI_SIGNING_SECRET && !process.env.KEIKI_AGENT_ID) {
  console.warn('Set KEIKI_AGENT_ID or KEIKI_SIGNING_SECRET: without either, any Keiki agent can send turns to this server.')
}
serve({ fetch: app.fetch, port }, () => console.log(`Listening on http://localhost:${port}`))
