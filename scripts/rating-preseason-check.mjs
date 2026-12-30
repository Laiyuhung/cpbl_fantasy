// 玩家積分（issue #484）啟用前檢查（#498 的清單）：只讀，不寫入任何資料。
//   npm run rating:preseason                    # 清單報告印到標準輸出
//   npm run --silent rating:preseason -- --out report.md # 寫到檔案（--silent：npm 不回顯指令，你輸入的路徑不會被印出來）
// 請用上面的 npm 指令（帶 --no-warnings）：直接 `node scripts/rating-preseason-check.mjs` 時，Node 會因為匯入 src/lib/shared 的檔案
//   （package.json 沒有 "type"）在 stderr 印出 MODULE_TYPELESS_PACKAGE_JSON 警告，內容含專案的絕對路徑（#528）。
//   警告在載入靜態 import 時就發出，早於這個檔案的任何程式碼，所以只能從指令列關掉。
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫；唯讀交易，結束一律 rollback）。
// 不會印出連線字串、金鑰、email、帳號或聯盟名稱；Vault 只檢查「存在與否」（只讀 vault.secrets 的名稱欄，不讀 decrypted_secrets）。
// 任何錯誤（讀 .env 檔、載入 pg、連線、交易設定、查詢、寫檔、未處理的例外）都只輸出「內建說明（代碼）」，不輸出原始錯誤訊息、SQL、連線字串或路徑（#521、#528）；
//   見 scripts/lib/rating-safe-error.mjs、scripts/lib/rating-preseason-entry.mjs 與 scripts/lib/rating-preseason-run.mjs。
// 查詢本身都在 scripts/lib/rating-preseason-facts.mjs：先確認物件存在才查，migration 還沒套用時也會印出完整的「未通過」報告（#508）。
// 結束碼：0 = 沒有未通過項目；1 = 有未通過項目（請不要開啟開關）；2 = 無法執行（讀不到 .env 檔、沒有設定連線、沒有 pg、連線或蒐集中斷）。
import fs from 'node:fs'
import { installSafeProcessHandlers } from './lib/rating-preseason-run.mjs'
import { runPreseasonEntry } from './lib/rating-preseason-entry.mjs'
import { RATING_SEASON_START } from '../src/lib/shared/ratingInputs.js'
import { RATING_EPOCH_DATE } from '../src/lib/shared/ratingReplay.js'

// 最後防線：任何沒被接住的例外或 rejection 都只印安全摘要（Node 預設會印出完整訊息與 stack）
installSafeProcessHandlers(process, (text) => process.stderr.write(text))

const code = await runPreseasonEntry({
  env: process.env,
  argv: process.argv,
  exists: (file) => fs.existsSync(file),
  readText: (file) => fs.readFileSync(file, 'utf8'),
  // pg 是開發相依套件（devDependencies）；沒有安裝時 runPreseasonEntry 只印固定的提示
  importPg: () => import('pg'),
  writeOut: (text) => process.stdout.write(text),
  writeErr: (text) => process.stderr.write(text),
  writeFile: (path, text) => fs.writeFileSync(path, text, 'utf8'),
  evalOptions: { seasonStart: RATING_SEASON_START, epoch: RATING_EPOCH_DATE },
})
process.exit(code)
