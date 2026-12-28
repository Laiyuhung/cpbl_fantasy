// 積分系統（issue #484）PR 1：資料驗證與乾跑。只讀，不寫入任何資料。
//   node scripts/rating-dryrun.mjs                 # 報告印到標準輸出
//   node scripts/rating-dryrun.mjs --out report.md # 寫到檔案
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫，唯讀交易，結束一律 rollback）
// 不會印出連線字串、金鑰、email 或帳號名稱；報告只含彙總數字。
import fs from 'node:fs'
import { analyze, render } from './lib/rating-dryrun-report.mjs'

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
    select s.league_id, s.scoring_type, s.batter_stat_categories as batter, s.pitcher_stat_categories as pitcher, s.max_teams, s.roster_positions,
           st.status, s.renewed_from,
           exists (select 1 from archived_leagues al where al.league_id = s.league_id) as archived,
           exists (select 1 from test_league t where t.league_id = s.league_id) as test,
           (select count(*)::int from league_members m where m.league_id = s.league_id) as members
    from league_settings s left join league_statuses st on st.league_id = s.league_id`))
    .map((r) => ({ ...r, batter_cats: r.batter || [], pitcher_cats: r.pitcher || [] }))

  const matchups = (await q(`
    select id, league_id, week_number, week_type,
           to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date,
           manager_id_a as a, manager_id_b as b, score_a::float8 as score_a, score_b::float8 as score_b,
           winner_manager_id as winner, is_tie, coalesce(tie_categories_count, 0) as tie_cats
    from league_matchups`))

  const cats = new Map((await q(`
    select matchup_id,
           count(*) filter (where result = 'a')::int as a, count(*) filter (where result = 'b')::int as b,
           count(*) filter (where result = 'tie')::int as tie
    from archived_matchup_categories group by matchup_id`)).map((r) => [r.matchup_id, { a: r.a, b: r.b, tie: r.tie }]))

  // 測試盟不進分析，也就不必讀它們的週統計（v_weekly_manager_stats 對未封存聯盟是即時計算，較慢）
  const weekly = await q(`
    select v.*, to_char(v.week_start, 'YYYY-MM-DD') as ws
    from v_weekly_manager_stats v
    where not exists (select 1 from test_league t where t.league_id = v.league_id)`)

  const analysis = analyze({ leagues, matchups, cats, weekly })
  const report = render(analysis, { generatedAt: new Date().toISOString().slice(0, 10) })
  if (outPath) fs.writeFileSync(outPath, report, 'utf8')
  else process.stdout.write(report)
} finally {
  await client.query('rollback').catch(() => {})
  await client.end()
}
