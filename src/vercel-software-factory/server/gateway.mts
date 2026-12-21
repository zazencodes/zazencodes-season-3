// Runs beside FX in the sandbox. FX 0.0.21 selects the model in a header
// but has no CLI option for the ordered fallback list.
import { spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'

const endpoint = 'https://ai-gateway.vercel.sh/v4/ai/language-model'

export function gatewayServer([primary, ...models]: string[], upstream = endpoint) {
  let lastModel: string | undefined
  const server = createServer(async (req, res) => {
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    try {
      if (req.method !== 'POST' || req.url !== '/v4/ai/language-model') {
        res.writeHead(404).end()
        return
      }
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string' && !['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding'].includes(key))
          headers.set(key, value)
      }
      let data = ''
      for await (const chunk of req.setEncoding('utf8')) data += chunk
      const body = JSON.parse(data)
      const stageRequest = headers.get('ai-language-model-id') === primary
      if (stageRequest) {
        body.providerOptions ??= {}
        body.providerOptions.gateway ??= {}
        body.providerOptions.gateway.models = models
      }
      const response = await fetch(upstream, {
        method: 'POST', headers, body: JSON.stringify(body), signal: abort.signal, redirect: 'error',
      })
      for (const key of ['content-type', 'retry-after', 'x-vercel-id']) {
        const value = response.headers.get(key)
        if (value) res.setHeader(key, value)
      }
      res.writeHead(response.status)
      if (!response.body) return void res.end()

      // Each tool turn can route differently. Attribute the report to the
      // final main request and forward the original SSE bytes to FX.
      const track = stageRequest && headers.get('x-ai-trace-kind') === 'main' && response.ok
      if (track) lastModel = undefined
      let pending = ''
      const decoder = new TextDecoder()
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          if (track) {
            const lines = (pending + decoder.decode(chunk, { stream: true })).split('\n')
            pending = lines.pop()!
            for (const line of lines) {
              if (!line.startsWith('data:') || !line.includes('"modelAttempts"')) continue
              const metadata = JSON.parse(line.slice(5)).providerMetadata
              const attempts = metadata?.gateway?.routing?.modelAttempts
              if (Array.isArray(attempts))
                lastModel = attempts.find((attempt) => attempt.success)?.canonicalSlug
            }
          }
          yield chunk
        }
      }, res)
    } catch {
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end()
    }
  })
  return { server, servedBy: () => lastModel }
}

if (import.meta.main) {
  const chain = process.argv.slice(2)
  const { server, servedBy } = gatewayServer(chain)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing Gateway port')
  const child = spawn('/vercel/fx', [
    'ask', '--provider', 'gateway', '--model', chain[0], '--stream-events', '--no-save', '--full-access',
  ], {
    stdio: [openSync('../prompt', 'r'), 'inherit', 'inherit'],
    env: { ...process.env, FX_GATEWAY_CHAT_URL: `http://127.0.0.1:${address.port}/v4/ai/language-model` },
  })
  const [code] = await once(child, 'close')
  server.close()
  server.closeAllConnections()
  if (servedBy()) console.log('\n' + JSON.stringify({ type: 'gateway_model', model: servedBy() }))
  process.exitCode = code ?? 1
}
