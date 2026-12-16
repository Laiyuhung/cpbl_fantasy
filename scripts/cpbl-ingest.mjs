// 在「沒被官網擋住的那台電腦」執行：把中職官網的比賽數據抓進資料庫（玩家只讀資料庫，不會打官網）。
//
//   node --no-warnings --conditions=react-server scripts/cpbl-ingest.mjs                  今天、已過開賽時間、還沒結束的比賽（排程每 5 分鐘跑這個）
//   node --no-warnings --conditions=react-server scripts/cpbl-ingest.mjs --dry-run        只列出會抓哪些比賽，不打官網
//   node --no-warnings --conditions=react-server scripts/cpbl-ingest.mjs --date 2026-09-04   指定日期（補抓某一天，不受「開賽 8 小時內」限制）
//   node --no-warnings --conditions=react-server scripts/cpbl-ingest.mjs --backfill --limit 30   補歷史：已打完但資料庫還沒有的比賽（一次最多 30 場）
//   其他：--delay 5000（場與場的間隔毫秒，最小 3000）、--from/--to（補歷史的日期範圍）
//
// 需要 .env.local 有 NEXT_PUBLIC_SUPABASE_URL 與 SUPABASE_SERVICE_ROLE_KEY。被官網擋住時會停手並記錄暫停時間，結束碼 2。
//
// Windows 工作排程器（每 5 分鐘）：動作＝啟動程式 `node`，引數 `--no-warnings scripts\\cpbl-ingest.mjs`，起始於專案資料夾（沒帶 --conditions=react-server 也可以，腳本會自己加旗標重跑，見 ensure-react-server.mjs）；
// 觸發程序＝每 5 分鐘重複、無限期。Linux／Mac：`*/5 * * * * cd /path/to/project && node --no-warnings --conditions=react-server scripts/cpbl-ingest.mjs >> /tmp/cpbl-ingest.log 2>&1`
import './ensure-react-server.mjs' // 必須是第一個 import
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { createClient } from '@supabase/supabase-js'
import { ingestToday, ingestBackfill, manualIngest } from '../src/lib/server/domains/adminCpbl/cpblIngest.js'
import { createScrapeDoMeter, usingScrapeDo } from '../src/lib/server/domains/adminCpbl/cpblLive.js'

dotenv.config({ path: fileURLToPath(new URL('../.env.local', import.meta.url)), quiet: true })

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const value = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY（.env.local）'); process.exit(1) }
const supabase = createClient(url, key)

const delayMs = Math.max(3000, Number(value('delay')) || 5000)
// 用量照樣寫進資料庫（scrape_do_usage，來源 script），和線上的抓取共用同一份本月上限
const meter = createScrapeDoMeter()
const opts = { delayMs, dryRun: flag('dry-run'), log: (m) => console.log(`[${new Date().toISOString()}] ${m}`), usageSource: 'script', meter }

// --game A-274：只抓指定的一場（賽季預設 2026，可加 --season）。想透過 Scrape.do 的台灣家用 IP 抓：.env.local 設 CPBL_FETCH_VIA=scrapedo 與 SCRAPE_DO_TOKEN
const gameArg = value('game')
const gm = gameArg && /^([A-Za-z])-(\d{1,4})$/.exec(gameArg)
if (gameArg && !gm) { console.error('--game 格式例如 A-274、G-1、D-229'); process.exit(1) }
console.log(`抓取方式：${usingScrapeDo() ? '透過 Scrape.do（台灣家用 IP，每個請求扣 10 credits）' : '直接連官網（用這台電腦的網路）'}`)

const result = gm
  ? await manualIngest(supabase, { season: Number(value('season')) || 2026, kindCode: gm[1].toUpperCase(), gameNo: Number(gm[2]) }, { minGapMs: 0, usageSource: 'script', meter })
  : flag('backfill')
  ? await ingestBackfill(supabase, { ...opts, limit: Number(value('limit')) || 20, from: value('from'), to: value('to') })
  : await ingestToday(supabase, { ...opts, date: value('date') })

console.log(JSON.stringify(result, null, 2))
if (usingScrapeDo()) { const u = meter.snapshot(); console.log(`Scrape.do 用量：${u.calls} 個請求、扣 ${u.credits} credits、帳戶剩餘 ${u.remaining ?? '?'}`) }
process.exit(result.blocked || result.paused || (gm && !['ok', 'nothing'].includes(result.outcome)) ? 2 : 0)
