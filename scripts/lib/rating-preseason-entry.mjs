// 啟用前檢查（#498）的「入口流程」：讀 .env 檔 → 檢查連線設定 → 載入 pg → 交給 runPreseasonCheck（#528）。
// 抽出來讓測試可以注入假的檔案系統、假的 import 與假的輸出，用行為驗證每一條錯誤路徑都只印固定訊息
//   （以前這段寫在 scripts/rating-preseason-check.mjs 裡，只有原始碼的正規式守門，換個變數名稱就驗不出洩漏）。
// scripts/rating-preseason-check.mjs 只負責把 node:fs、process、import('pg') 接進來。
//
// 輸出規則與 rating-preseason-run.mjs 相同：錯誤只輸出固定文字＋formatSafeError 的「內建說明（代碼）」，
//   不輸出原始錯誤訊息、stack、連線字串或檔案的絕對路徑（檔名只會是 ENV_FILES 裡的固定相對名稱）。
// 結束碼：讀不到 .env 檔、沒有連線設定、沒有 pg → 2；其餘交給 runPreseasonCheck（0／1／2）。
import { runPreseasonCheck } from './rating-preseason-run.mjs'
import { formatSafeError, GENERIC_FILE_SUMMARY } from './rating-safe-error.mjs'

/** 依序讀取的環境變數檔（相對於目前的工作目錄；已在環境變數中的值不會被覆蓋） */
export const ENV_FILES = ['.env.local', '.env']
export const MISSING_DB_URL_MESSAGE = '請設定 SUPABASE_DB_URL'
export const MISSING_PG_MESSAGE = '需要 pg：請先在專案資料夾執行 npm ci（pg 是開發相依套件）'

/**
 * 讀 .env 檔，把還沒設定的變數寫進 env。
 * @param {object} o
 * @param {(file: string) => boolean} o.exists
 * @param {(file: string) => string} o.readText
 * @param {Record<string, string|undefined>} o.env 會被修改
 * @returns {{ ok: true } | { ok: false, message: string }} message 是固定文字＋安全摘要（例如「無法讀取 .env.local：路徑是資料夾（EISDIR）」）
 */
export function loadEnvFiles({ exists, readText, env }) {
  // 檔名只用固定清單（不接受呼叫端傳入），錯誤訊息裡的檔名因此不可能是絕對路徑（Codex 審查 #529）
  for (const file of ENV_FILES) {
    let text
    try {
      if (!exists(file)) continue
      text = readText(file)
    } catch (e) {
      return { ok: false, message: `無法讀取 ${file}：${formatSafeError(e, { fallback: GENERIC_FILE_SUMMARY })}` }
    }
    for (const line of String(text ?? '').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
      if (m && !(m[1] in env)) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  }
  return { ok: true }
}

/**
 * 載入 pg。載入失敗（沒有安裝、模組壞掉）一律只回固定訊息，不轉述 import 的錯誤（裡面有本機絕對路徑）。
 * @param {() => Promise<any>} importPg
 * @returns {Promise<{ ok: true, pg: any } | { ok: false, message: string }>}
 */
export async function loadPg(importPg) {
  try {
    const mod = await importPg()
    const pg = mod?.default ?? mod
    if (typeof pg?.Client !== 'function') return { ok: false, message: MISSING_PG_MESSAGE }
    return { ok: true, pg }
  } catch {
    return { ok: false, message: MISSING_PG_MESSAGE }
  }
}

/**
 * 整個入口流程。
 * @param {object} o
 * @param {Record<string, string|undefined>} o.env 環境變數（會被 .env 檔補上）
 * @param {string[]} o.argv 命令列參數（含 node 與腳本路徑，與 process.argv 相同）
 * @param {(file: string) => boolean} o.exists
 * @param {(file: string) => string} o.readText
 * @param {() => Promise<any>} o.importPg
 * @param {(text: string) => void} o.writeOut
 * @param {(text: string) => void} o.writeErr
 * @param {(path: string, text: string) => void} o.writeFile
 * @param {{seasonStart: string, epoch: string}} o.evalOptions
 * @param {typeof runPreseasonCheck} [o.run] 測試用
 * @returns {Promise<number>} 結束碼
 */
export async function runPreseasonEntry({ env, argv, exists, readText, importPg, writeOut, writeErr, writeFile, evalOptions, run = runPreseasonCheck }) {
  const loaded = loadEnvFiles({ exists, readText, env })
  if (!loaded.ok) { writeErr(`${loaded.message}\n`); return 2 }
  if (!env.SUPABASE_DB_URL) { writeErr(`${MISSING_DB_URL_MESSAGE}\n`); return 2 }
  const pgLoad = await loadPg(importPg)
  if (!pgLoad.ok) { writeErr(`${pgLoad.message}\n`); return 2 }
  const { pg } = pgLoad

  const outIdx = argv.indexOf('--out')
  const outPath = outIdx > 0 ? argv[outIdx + 1] ?? null : null

  return run({
    // 連線字串只存在這個閉包裡，不會傳進輸出的程式
    createClient: () => new pg.Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } }),
    outPath,
    writeOut,
    writeErr,
    writeFile,
    evalOptions,
  })
}
