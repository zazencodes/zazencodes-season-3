import { DatabaseSync } from 'node:sqlite'
import type { Activity, Job, Models, Summary } from '../shared.ts'
import { defaults, parseModels } from './pipeline.ts'

type State = Omit<Job, 'events'>

export class Store {
  db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY, models TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (job TEXT NOT NULL, value TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS by_job ON events(job);
    `)
  }

  nextNumber() {
    return Number(this.db.prepare('SELECT count(*) AS n FROM jobs').get()!.n) + 1
  }

  recover() {
    for (const row of this.list()) {
      if (row.previewUrl && row.status === 'ready') {
        const job = this.get(row.id)!
        delete job.previewUrl
        this.save(job, {
          kind: 'system',
          text: 'Lost preview connection on restart. Remote expiry still applies.',
          at: new Date().toISOString(),
        })
        continue
      }
      if (row.status !== 'running' && row.status !== 'queued') continue
      const job = this.get(row.id)!
      delete job.previewUrl
      for (const span of Object.values(job.timings ?? {})) {
        if (span.status === 'running') {
          span.status = 'failed'
          span.end = job.updatedAt
        }
      }
      job.status = 'failed'
      job.error = 'Factory stopped during this job. Submit again to start a new sandbox.'
      this.save(job, { kind: 'error', text: job.error, at: new Date().toISOString() })
    }
  }

  settings(): Models {
    const row = this.db.prepare('SELECT models FROM settings WHERE id=1').get()
    if (!row) return structuredClone(defaults)
    const saved = JSON.parse(String(row.models))
    return parseModels({ ...defaults, ...saved })
  }

  configure(models: Models) {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (1,?)').run(JSON.stringify(models))
  }

  list(): Summary[] {
    return this.db
      .prepare(
        `SELECT json_remove(state,'$.patch','$.artifacts','$.timings','$.checks') AS summary FROM jobs ORDER BY rowid DESC`,
      )
      .all()
      .map((row) => JSON.parse(String(row.summary)))
  }

  get(id: string): Job | undefined {
    const row = this.db.prepare('SELECT state FROM jobs WHERE id=?').get(id)
    if (!row) return
    const state: State = JSON.parse(String(row.state))
    const events = this.db.prepare('SELECT value FROM events WHERE job=? ORDER BY rowid').all(id)
    return { ...state, events: events.map((row) => JSON.parse(String(row.value))) }
  }

  append(id: string, event: Activity) {
    this.db.prepare('INSERT INTO events VALUES (?,?)').run(id, JSON.stringify(event))
  }

  save(job: Job, event?: Activity) {
    job.updatedAt = new Date().toISOString()
    const { events, ...state } = job
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare('INSERT INTO jobs VALUES (?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state')
        .run(job.id, JSON.stringify(state))
      if (job.status === 'discarded') this.db.prepare('DELETE FROM events WHERE job=?').run(job.id)
      if (event) this.append(job.id, event)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
