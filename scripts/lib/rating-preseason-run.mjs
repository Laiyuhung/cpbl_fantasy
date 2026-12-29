// 啟用前檢查（#498）的「執行流程」：連線 → 交易設定 → 蒐集事實 → 判定 → 輸出報告。
// 抽出來讓測試可以注入假的資料庫連線、假的輸出，驗證「任何一個階段出錯都不會把連線字串、密碼、SQL 印出去」（#521）。
// scripts/rating-preseason-check.mjs 只負責讀環境變數、載入 pg、呼叫這裡。
//
// 輸出規則：stdout、stderr、--out 報告檔裡的錯誤，一律只有 formatSafeError 產生的「內建說明（代碼）」。
//   · 不輸出 error.message、stack、detail、hint、query、完整 SQL、連線字串、檔案路徑。
//   · 結束碼：0 = 沒有未通過項目；1 = 有未通過項目；2 = 無法執行（連線失敗、交易設定失敗、蒐集中斷、寫不出報告檔）。
import { evaluateChecks, renderReport, exitCodeOf } from './rating-preseason-core.mjs'
import { collectFacts, SESSION_SETUP } from './rating-preseason-facts.mjs'
import { formatSafeError, GENERIC_CONNECT_SUMMARY, GENERIC_FILE_SUMMARY } from './rating-safe-error.mjs'

/**
 * @param {object} o
 * @param {() => {connect(): Promise<void>, query(sql: string, params?: any[]): Promise<{rows: any[]}>, end(): Promise<void>}} o.createClient 建立資料庫連線物件（不傳連線字串進來：呼叫端的閉包持有，這裡看不到也印不出來）
 * @param {string|null} o.outPath 報告檔路徑（null＝印到 stdout）
 * @param {(text: string) => void} o.writeOut 標準輸出
 * @param {(text: string) => void} o.writeErr 標準錯誤
 * @param {(path: string, text: string) => void} o.writeFile 寫報告檔
 * @param {{seasonStart: string, epoch: string}} o.evalOptions
 * @returns {Promise<number>} 結束碼
 */
export async function runPreseasonCheck({ createClient, outPath = null, writeOut, writeErr, writeFile, evalOptions }) {
  let client
  try {
    client = createClient()
    await client.connect()
  } catch (e) {
    writeErr(`無法連線資料庫：${formatSafeError(e, { fallback: GENERIC_CONNECT_SUMMARY })}\n`)
    // 連線沒成功就沒有交易要收；end 失敗也不輸出任何細節
    try { await client?.end?.() } catch { /* 忽略 */ }
    return 2
  }
  let code = 2
  try {
    // 唯讀交易、逾時、row_security = off（受 RLS 過濾的查詢要明確失敗，不能靜默回空集合；見 SESSION_SETUP 的說明）
    for (const statement of SESSION_SETUP) await client.query(statement)
    const facts = await collectFacts(async (sql, params) => (await client.query(sql, params)).rows)
    const checks = evaluateChecks(facts, evalOptions)
    const report = renderReport(checks, { today: facts.today })
    if (outPath) {
      try { writeFile(outPath, report) } catch (e) {
        writeErr(`無法寫入報告檔：${formatSafeError(e, { fallback: GENERIC_FILE_SUMMARY })}\n`)
        return 2
      }
    } else writeOut(report)
    code = exitCodeOf(checks)
  } catch (e) {
    writeErr(`檢查中斷：${formatSafeError(e)}\n`)
    code = 2
  } finally {
    try { await client.query('rollback') } catch { /* 忽略 */ }
    try { await client.end() } catch { /* 忽略 */ }
  }
  return code
}

/** 行程層級的最後防線（未處理的例外／rejection）：只輸出安全摘要，結束碼 2 */
export function installSafeProcessHandlers(proc, writeErr) {
  const handle = (e) => {
    writeErr(`檢查失敗：${formatSafeError(e)}\n`)
    proc.exit(2)
  }
  proc.on('uncaughtException', handle)
  proc.on('unhandledRejection', handle)
}
