// 測試用：真正的 PostgreSQL（多連線）版本的夾具，給需要「雙連線併發」的測試用（PGlite 只有單一連線）。
// 只有設了環境變數 TEST_PG_URL（指向一個可以建資料庫的本機 PostgreSQL，例如 scripts/local-pg.mjs 啟動的）才會執行，否則測試自動略過。
// 每個測試建一個全新的資料庫（不碰既有資料庫），結束時刪除。絕對不要把 TEST_PG_URL 指到正式資料庫。
import { createRequire } from 'node:module'
import { LEAGUE_SCHEMA } from './pglite-league-fixture.mjs'
import { BEFORE_P3, MIG_P2, MIG_TABLES, MIG_FUNCS } from './pglite-offline-draft.mjs'

export const REAL_PG_URL = process.env.TEST_PG_URL || ''
const require_ = createRequire(import.meta.url)
let _pg = null
function pgModule() {
  if (_pg) return _pg
  try { _pg = require_(process.env.TEST_PG_MODULE || 'pg') } catch { _pg = false }
  return _pg
}
export const realPgAvailable = () => Boolean(REAL_PG_URL) && Boolean(pgModule())

// 與 PGlite 相同介面的最小 adapter：query／exec／close；conn() 再開一條獨立連線（併發用）
const OPEN = new Set()
/** 測試失敗時沒走到 db.close() 也要收乾淨（否則連線不放、測試程序掛住） */
export const closeAllRealDbs = () => Promise.all([...OPEN].map((d) => d.close()))

class Conn {
  constructor(client) { this.client = client }
  query(sql, params = []) { return this.client.query(sql, params) }
  exec(sql) { return this.client.query(sql) }
  async close() { await this.client.end().catch(() => {}) }
}
class RealDb extends Conn {
  constructor(client, cfg, name, admin) { super(client); this.cfg = cfg; this.name = name; this.admin = admin; this.extra = [] }
  async conn() { const c = new (pgModule().Client)({ ...this.cfg, database: this.name }); await c.connect(); const k = new Conn(c); this.extra.push(k); return k }
  async close() {
    OPEN.delete(this)
    for (const k of this.extra) await k.close()
    await super.close()
    await this.admin.query(`drop database if exists "${this.name}" with (force)`).catch(() => {})
    await this.admin.end().catch(() => {})
  }
}

const SCHEMA = LEAGUE_SCHEMA.replace(/create role (\w+) nologin;/g, (_, r) => `do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$;`)

/** 建一個全新的資料庫並執行 steps（也給其他真實 PostgreSQL 測試用，例如積分的 rating_apply_replay）。 */
export async function makeRealDb(steps) {
  const { Client } = pgModule()
  const base = new URL(REAL_PG_URL)
  const cfg = { host: base.hostname, port: Number(base.port || 5432), user: decodeURIComponent(base.username), password: decodeURIComponent(base.password) }
  const admin = new Client({ ...cfg, database: base.pathname.slice(1) || 'postgres' })
  await admin.connect()
  const name = `zz_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`create database "${name}"`)
  const client = new Client({ ...cfg, database: name })
  await client.connect()
  const db = new RealDb(client, cfg, name, admin)
  OPEN.add(db)
  try { await steps(db); return db } catch (e) { await db.close(); throw e }
}

/** 與 pglite-offline-draft.mjs 的 dbP3() 相同內容（套用到 20270180 為止），但是真正的 PostgreSQL */
export const realDbP3 = () => makeRealDb(async (db) => {
  await db.exec(SCHEMA)
  for (const s of BEFORE_P3) await db.exec(s.sql)
  for (const v of ['20270177_finish_draft_function', '20270176_auto_generate_clear_stale_waiver', '20270173_draft_reorder_changed', '20270127_transfer_league_manager', '20270155_league_transfer_requests']) {
    await db.query('insert into schema_migrations (version) values ($1) on conflict do nothing', [v])
  }
  await db.exec(MIG_P2)
  await db.exec(MIG_TABLES)
  await db.exec(MIG_FUNCS)
})
