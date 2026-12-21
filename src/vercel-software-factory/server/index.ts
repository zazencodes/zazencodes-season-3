import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Store } from './store.ts'
import { createApp } from './app.ts'
import { openSandbox } from './sandbox.ts'

process.umask(0o077)
const dir = join(homedir(), '.software-factory')
mkdirSync(dir, { recursive: true, mode: 0o700 })
const store = new Store(join(dir, 'factory.sqlite'))
const app = createApp(store, openSandbox)
const server = app.listen(4317, '127.0.0.1', () => {
  store.recover()
  console.log('Software Factory → http://127.0.0.1:4317')
})

for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    server.close()
    setTimeout(() => process.exit(1), 20000).unref()
    await app.locals.shutdown()
  })
