// 啟動本機內嵌 PostgreSQL，給 tests/draft-concurrency.test.mjs 這類需要真實多連線的測試用（PGlite 只有單一連線）。
// 用法（需要先 `npm i --no-save embedded-postgres pg`，不會寫進 package.json）：
//   node scripts/local-pg.mjs                      # 前景執行，Ctrl+C 結束；資料夾在系統暫存目錄，結束即刪
//   TEST_PG_URL=postgres://postgres:pw@localhost:54329/postgres node --no-warnings --conditions=react-server --import ./tests/register.mjs --test tests/draft-concurrency.test.mjs
// 只綁本機、不碰任何既有資料庫；測試每次都建全新資料庫。絕對不要把 TEST_PG_URL 指到正式資料庫。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let EmbeddedPostgres
try { ({ default: EmbeddedPostgres } = await import('embedded-postgres')) } catch {
  console.error('找不到 embedded-postgres，請先執行：npm i --no-save embedded-postgres pg')
  process.exit(1)
}
const port = Number(process.env.LOCAL_PG_PORT || 54329)
const dir = mkdtempSync(join(tmpdir(), 'cpbl-local-pg-'))
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'pw', port, persistent: false })
const stop = async () => { try { await pg.stop() } catch {} ; try { rmSync(dir, { recursive: true, force: true }) } catch {} ; process.exit(0) }
process.on('SIGINT', stop); process.on('SIGTERM', stop)
await pg.initialise(); await pg.start()
console.log(`READY  TEST_PG_URL=postgres://postgres:pw@localhost:${port}/postgres`)
setInterval(() => {}, 1 << 30)
