// 玩家積分（issue #484）啟用前檢查（#498 的清單）：只讀，不寫入任何資料。
//   node scripts/rating-preseason-check.mjs                 # 清單報告印到標準輸出
//   node scripts/rating-preseason-check.mjs --out report.md # 寫到檔案
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫；唯讀交易，結束一律 rollback）。
// 不會印出連線字串、金鑰、email、帳號或聯盟名稱；Vault 只檢查「存在與否」（只讀 vault.secrets 的名稱欄，不讀 decrypted_secrets）。
// 任何錯誤（連線、交易設定、查詢、寫檔、未處理的例外）都只輸出「內建說明（代碼）」，不輸出原始錯誤訊息、SQL、連線字串或路徑（#521）；
//   見 scripts/lib/rating-safe-error.mjs 與 scripts/lib/rating-preseason-run.mjs。
// 查詢本身都在 scripts/lib/rating-preseason-facts.mjs：先確認物件存在才查，migration 還沒套用時也會印出完整的「未通過」報告（#508）。
// 結束碼：0 = 沒有未通過項目；1 = 有未通過項目（請不要開啟開關）；2 = 無法執行（沒有設定連線、沒有 pg、連線或蒐集中斷）。
import fs from 'node:fs'
import { runPreseasonCheck, installSafeProcessHandlers } from './lib/rating-preseason-run.mjs'
import { RATING_SEASON_START } from '../src/lib/shared/ratingInputs.js'
import { RATING_EPOCH_DATE } from '../src/lib/shared/ratingReplay.js'

// 最後防線：任何沒被接住的例外或 rejection 都只印安全摘要（Node 預設會印出完整訊息與 stack）
installSafeProcessHandlers(process, (text) => process.stderr.write(text))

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

const code = await runPreseasonCheck({
  // 連線字串只存在這個閉包裡，不會傳進輸出的程式
  createClient: () => new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } }),
  outPath,
  writeOut: (text) => process.stdout.write(text),
  writeErr: (text) => process.stderr.write(text),
  writeFile: (path, text) => fs.writeFileSync(path, text, 'utf8'),
  evalOptions: { seasonStart: RATING_SEASON_START, epoch: RATING_EPOCH_DATE },
})
process.exit(code)
