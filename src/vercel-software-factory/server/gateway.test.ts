import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { test, type TestContext } from 'node:test'
import { gatewayServer } from './gateway.mts'

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return `http://127.0.0.1:${address.port}/v4/ai/language-model`
}

test('FX requests retain the primary header, options and stream across tool turns', async t => {
  const models = ['test/first', 'test/next', 'test/last']
  const received: unknown[] = []
  const modelAttempts = models.map(canonicalSlug => ({ canonicalSlug, success: canonicalSlug === 'test/last' }))
  const finish = { type: 'finish', providerMetadata: { gateway: { routing: { modelAttempts } } } }
  const stream = 'data: ' + JSON.stringify(finish) + '\n\ndata: [DONE]\n\n'
  const upstream = await listen(t, createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    received.push([req.headers['ai-language-model-id'], JSON.parse(data)])
    if (received.length === 3) {
      res.writeHead(503, { 'retry-after': '5' }).end('unavailable')
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(stream.slice(0, 33))
    setImmediate(() => res.end(stream.slice(33)))
  }))
  const { server, servedBy } = gatewayServer(models, upstream)
  const url = await listen(t, server)
  const send = () => fetch(url, {
    method: 'POST',
    headers: { 'ai-language-model-id': models[0], 'x-ai-trace-kind': 'main' },
    body: JSON.stringify({ prompt: 'こんにちは', providerOptions: { gateway: { caching: 'auto' }, other: {} } }),
  })
  for (let i = 0; i < 2; i++) {
    assert.equal(await (await send()).text(), stream)
    assert.equal(servedBy(), 'test/last')
    assert.deepEqual(received[i], [models[0], {
      prompt: 'こんにちは', providerOptions: { gateway: { caching: 'auto', models: models.slice(1) }, other: {} },
    }])
  }
  const error = await send()
  assert.equal(error.status, 503)
  assert.equal(error.headers.get('retry-after'), '5')
  assert.equal(await error.text(), 'unavailable')
  assert.equal(received.length, 3)
})
