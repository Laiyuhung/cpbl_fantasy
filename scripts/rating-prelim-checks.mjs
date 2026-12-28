// 積分系統（issue #484）PR 4 前置確認：只讀，不寫入任何資料。
//   node scripts/rating-prelim-checks.mjs                 # 報告印到標準輸出
//   node scripts/rating-prelim-checks.mjs --out report.md # 寫到檔案
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫，唯讀交易，結束一律 rollback）
// 不會印出連線字串、金鑰、email、帳號或聯盟名稱；報告只含彙總數字。
import fs from 'node:fs'
import { analyze, render } from './lib/rating-prelim-report.mjs'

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
try {
  await client.query('begin read only')
  await client.query("set local statement_timeout = '120s'")
  const q = async (sql) => (await client.query(sql)).rows

  const leagues = (await q(`
    select s.league_id, s.scoring_type, s.batter_stat_categories as batter, s.pitcher_stat_categories as pitcher, s.roster_positions,
           exists (select 1 from test_league t where t.league_id = s.league_id) as test,
           (select count(*)::int from league_members m where m.league_id = s.league_id) as members
    from league_settings s`))
    .map((r) => ({ ...r, batter_cats: r.batter || [], pitcher_cats: r.pitcher || [] }))

  // 測試盟不進分析，也就不必讀它們的週統計
  const weekly = await q(`
    select v.*, to_char(v.week_start, 'YYYY-MM-DD') as ws
    from v_weekly_manager_stats v
    where not exists (select 1 from test_league t where t.league_id = v.league_id)`)

  const analysis = analyze({ leagues, weekly })
  const report = render(analysis, { generatedAt: new Date().toISOString().slice(0, 10) })
  if (outPath) fs.writeFileSync(outPath, report, 'utf8')
  else process.stdout.write(report)
} finally {
  await client.query('rollback').catch(() => {})
  await client.end()
}
