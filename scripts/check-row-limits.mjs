// 檢查「沒有分頁、可能被 PostgREST 單次 1000 列上限截斷」的查詢實際有多少列。只讀。
// 列數 ≥ 800 就警告（接近上限，建議改用 pagedQuery）；≥ 1000 代表已經在少資料。
//   node scripts/check-row-limits.mjs
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫，唯讀交易）
import fs from 'node:fs'
for (const f of ['.env.local', '.env']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
}
if (!process.env.SUPABASE_DB_URL) { console.error('請設定 SUPABASE_DB_URL'); process.exit(2) }
// pg 不是專案相依套件（只有這支腳本用到）：沒有就提示用 --no-save 暫時安裝
let pg
try { pg = (await import('pg')).default } catch { console.error('需要 pg：先執行 npm i pg --no-save'); process.exit(2) }
const k = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
await k.connect()
await k.query('begin read only')
const window14 = (t) => `select coalesce(max(c),0)::int n from (select (select count(*) from ${t} b where b.is_major and b.game_date >= d.d-14 and b.game_date < d.d) c from (select distinct game_date d from ${t} where is_major) d) x`
const checks = [
  ['gameDayStatus：任一 14 天窗口的打者出賽列（最大值）', window14('batting_stats'), 'gameDayStatus 已用 pagedQuery'],
  ['gameDayStatus：任一 14 天窗口的投手出賽列（最大值）', window14('pitching_stats'), 'gameDayStatus 已用 pagedQuery'],
  ['batting_stats 單日最大列數', 'select coalesce(max(c),0)::int n from (select count(*) c from batting_stats where is_major group by game_date) x', ''],
  ['player_list 全表', 'select count(*)::int n from player_list', 'gameDayStatus 讀全表（未分頁）'],
  ['real_life_player_status 一軍', "select count(*)::int n from real_life_player_status where status='MAJOR'", ''],
  ['v_weekly_league_batting_stats 單一聯盟單週最大列數', 'select coalesce(max(c),0)::int n from (select count(*) c from v_weekly_league_batting_stats group by league_id, week_number) x', 'matchups/player-stats（未分頁）'],
  ['v_weekly_league_pitching_stats 單一聯盟單週最大列數', 'select coalesce(max(c),0)::int n from (select count(*) c from v_weekly_league_pitching_stats group by league_id, week_number) x', 'matchups/player-stats（未分頁）'],
]
let warn = 0
for (const [label, sql, note] of checks) {
  const n = (await k.query(sql)).rows[0].n
  const flag = n >= 1000 ? '✘ 已超過上限' : n >= 800 ? '⚠ 接近上限' : 'OK'
  if (n >= 800 && !note.includes('已用')) warn++
  console.log(`${flag.padEnd(10)} ${String(n).padStart(6)}  ${label}${note ? `（${note}）` : ''}`)
}
await k.query('rollback'); await k.end()
process.exit(warn ? 1 : 0)
