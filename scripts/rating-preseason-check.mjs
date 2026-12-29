// 玩家積分（issue #484）啟用前檢查（#498 的清單）：只讀，不寫入任何資料。
//   node scripts/rating-preseason-check.mjs                 # 清單報告印到標準輸出
//   node scripts/rating-preseason-check.mjs --out report.md # 寫到檔案
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫；唯讀交易，結束一律 rollback）。
// 不會印出連線字串、金鑰、email、帳號或聯盟名稱；Vault 只檢查「存在與否」（只讀 vault.secrets 的名稱欄，不讀 decrypted_secrets）。
// 查詢本身都在 scripts/lib/rating-preseason-facts.mjs：先確認物件存在才查，migration 還沒套用時也會印出完整的「未通過」報告（#508）。
// 結束碼：0 = 沒有未通過項目；1 = 有未通過項目（請不要開啟開關）；2 = 無法執行（沒有設定連線、沒有 pg）。
import fs from 'node:fs'
import { evaluateChecks, renderReport, exitCodeOf } from './lib/rating-preseason-core.mjs'
import { collectFacts, SESSION_SETUP } from './lib/rating-preseason-facts.mjs'
import { RATING_SEASON_START } from '../src/lib/shared/ratingInputs.js'
import { RATING_EPOCH_DATE } from '../src/lib/shared/ratingReplay.js'

for (const f of ['.env.local', '.env']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
}
if (!process.env.SUPABASE_DB_URL) { console.error('請設定 SUPABASE_DB_URL'); process.exit(2) }
// pg 不是專案相依套件（只有這類腳本用到）：沒有就提示用 --no-save 暫時安裝
let pg
try { pg = (await import('pg')).default } catch { console.error('需要 pg：先執行 npm i pg --no-save'); process.exit(2) }

const outIdx = process.argv.indexOf('--out')
const outPath = outIdx > 0 ? process.argv[outIdx + 1] : null

const client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
await client.connect()
let code = 0
try {
  // 唯讀交易、逾時、row_security = off（受 RLS 過濾的查詢要明確失敗，不能靜默回空集合；見 SESSION_SETUP 的說明）
  for (const statement of SESSION_SETUP) await client.query(statement)
  const facts = await collectFacts(async (sql, params) => (await client.query(sql, params)).rows)
  const checks = evaluateChecks(facts, { seasonStart: RATING_SEASON_START, epoch: RATING_EPOCH_DATE })
  const report = renderReport(checks, { today: facts.today })
  if (outPath) fs.writeFileSync(outPath, report, 'utf8')
  else process.stdout.write(report)
  code = exitCodeOf(checks)
} finally {
  await client.query('rollback').catch(() => {})
  await client.end()
}
process.exit(code)
