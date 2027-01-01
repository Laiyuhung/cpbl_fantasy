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
// Windows 上 postgres 剛停、檔案還被佔用時 rmSync 會 EBUSY：等一下重試幾次，最後還刪不掉就印出路徑讓人手動清
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const stop = async () => {
  try { await pg.stop() } catch {}
  for (let i = 0; i < 10; i++) {
    try { rmSync(dir, { recursive: true, force: true }); break } catch (e) {
      if (i === 9) console.error(`暫存資料夾沒刪掉，請手動刪除：${dir}（${e.code || e.message}）`)
      else await sleep(500)
    }
  }
  process.exit(0)
}
process.on('SIGINT', stop); process.on('SIGTERM', stop)
await pg.initialise(); await pg.start()
console.log(`READY  TEST_PG_URL=postgres://postgres:pw@localhost:${port}/postgres`)
setInterval(() => {}, 1 << 30)
