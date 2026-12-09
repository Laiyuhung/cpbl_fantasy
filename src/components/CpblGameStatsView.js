'use client'

import { ScrollTable } from '@/components/CpblBoxView'
// （CpblBoxView 也會引入本檔的 ManualStatTables；兩者只在執行時互相使用，沒有載入順序問題）

// 已登錄的單場打者／投手成績（沒有官網逐局數據的比賽用）：
//   上方比分板 → 客／主隊切換 → 打擊表、投球表（左側球員固定、橫向可滑動、斑馬紋、重點數據著色）
const BAT = [['AB', 'at_bats'], ['R', 'runs'], ['H', 'hits'], ['RBI', 'rbis'], ['2B', 'doubles'], ['3B', 'triples'], ['HR', 'home_runs'], ['BB', 'walks'], ['K', 'strikeouts'], ['SB', 'stolen_bases'], ['CS', 'caught_stealing'], ['E', 'errors'], ['AVG', 'avg']]
const PIT = [['IP', 'innings_pitched'], ['BF', 'batters_faced'], ['NP', 'pitches_thrown'], ['H', 'hits_allowed'], ['HR', 'home_runs_allowed'], ['BB', 'walks'], ['K', 'strikeouts'], ['R', 'runs_allowed'], ['ER', 'earned_runs'], ['ERA', 'era'], ['WHIP', 'whip']]

const TH = 'px-2.5 py-2 text-right text-[11px] font-bold tracking-wide'
const TD = 'px-2.5 py-2 text-right font-mono tabular-nums'
const NAME_TH = `${TH} sticky left-0 z-10 w-32 min-w-[8rem] max-w-[8rem] !text-left bg-slate-100 shadow-[2px_0_0_0_rgba(100,116,139,0.25)] dark:bg-slate-800 sm:w-40 sm:min-w-[10rem] sm:max-w-[10rem]`
const NAME_TD = 'sticky left-0 z-10 w-32 min-w-[8rem] max-w-[8rem] bg-inherit px-2.5 py-2 text-left shadow-[2px_0_0_0_rgba(100,116,139,0.25)] sm:w-40 sm:min-w-[10rem] sm:max-w-[10rem]'
const ZEBRA = 'bg-white even:bg-slate-50 dark:bg-slate-900 dark:even:bg-slate-800/70'

const DECISION = { W: 'bg-emerald-500 text-white', L: 'bg-rose-500 text-white', SV: 'bg-sky-500 text-white', S: 'bg-sky-500 text-white', HLD: 'bg-amber-400 text-slate-900', H: 'bg-amber-400 text-slate-900', BS: 'bg-slate-500 text-white' }

// 派生欄（單場數據自己算：AVG＝H/AB、ERA＝ER×9/IP、WHIP＝(BB+H)/IP）；沒打數／沒投局數顯示 –
const ipToOuts = (ip) => { const [w, f] = String(ip ?? 0).split('.'); return (Number(w) || 0) * 3 + (Number(f) || 0) }
const outsToIp = (o) => `${Math.floor(o / 3)}${o % 3 ? `.${o % 3}` : '.0'}`
const DERIVED = {
  avg: (r) => { const ab = Number(r.at_bats) || 0; return ab > 0 ? (Number(r.hits) / ab).toFixed(3).replace(/^0/, '') : '–' },
  era: (r) => { const o = ipToOuts(r.innings_pitched); return o > 0 ? ((Number(r.earned_runs) || 0) * 27 / o).toFixed(2) : '–' },
  whip: (r) => { const o = ipToOuts(r.innings_pitched); return o > 0 ? (((Number(r.walks) || 0) + (Number(r.hits_allowed) || 0)) * 3 / o).toFixed(2) : '–' },
}
const valueOf = (r, k) => (DERIVED[k] ? DERIVED[k](r) : (r[k] ?? 0))

const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0)
// 局數用「.1／.2」表示 1／3、2／3 局，加總要換成出局數再轉回來

// 數字著色：安打、全壘打、打點、三振等有意義的數據才凸顯，0 淡化
function cellCls(key, v, kind) {
  const n = Number(v) || 0
  if (kind === 'bat') {
    if ((key === 'hits' || key === 'rbis' || key === 'runs') && n > 0) return 'font-black text-red-500 dark:text-red-400'
    if ((key === 'home_runs' || key === 'doubles' || key === 'triples') && n > 0) return 'font-black text-red-500 dark:text-red-400'
    if ((key === 'walks' || key === 'stolen_bases') && n > 0) return 'font-bold text-yellow-600 dark:text-yellow-300'
    if (key === 'errors' && n > 0) return 'font-bold text-rose-500'
  } else {
    if (key === 'strikeouts' && n > 0) return 'font-black text-red-500 dark:text-red-400'
    if ((key === 'runs_allowed' || key === 'earned_runs' || key === 'home_runs_allowed') && n > 0) return 'font-bold text-rose-500'
  }
  return n === 0 ? 'text-slate-400 dark:text-slate-600' : ''
}

function StatTable({ title, rows, cols, kind, totals }) {
  if (!rows.length) return null
  return (
    <section className="space-y-1.5">
      <h4 className="flex items-center gap-2 text-sm font-black text-slate-800 dark:text-slate-100">
        <span className="h-4 w-1 rounded-full bg-cyan-500" />{title}
      </h4>
      <ScrollTable>
        <table className="w-full min-w-[38rem] overflow-hidden rounded-lg text-xs sm:text-sm">
          <thead className="text-slate-500 dark:text-slate-400">
            <tr className="bg-slate-100 dark:bg-slate-800">
              <th className={NAME_TH}>球員</th>
              {cols.map(([h]) => <th key={h} className={`${TH} bg-slate-100 dark:bg-slate-800`}>{h}</th>)}
            </tr>
          </thead>
          <tbody className="text-slate-800 dark:text-slate-100">
            {rows.map((r, i) => (
              <tr key={i} className={`border-t border-slate-100 dark:border-white/5 ${ZEBRA}`}>
                <td className={NAME_TD}>
                  <div className="flex items-center gap-1.5">
                    <span title={r.name} className="truncate font-semibold">{r.name}</span>
                    {kind === 'bat' && r.position && <span className="shrink-0 rounded bg-slate-500/15 px-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">{r.position}</span>}
                    {kind === 'pit' && r.record && <span className={`shrink-0 rounded px-1.5 text-[10px] font-black ${DECISION[r.record] || 'bg-slate-500/20 text-slate-600 dark:text-slate-300'}`}>{r.record}</span>}
                  </div>
                </td>
                {cols.map(([h, k]) => <td key={h} className={`${TD} ${DERIVED[k] ? 'font-semibold' : cellCls(k, r[k], kind)}`}>{valueOf(r, k)}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300 bg-slate-100 font-black text-slate-800 dark:border-white/20 dark:bg-slate-800 dark:text-white">
              <td className={`${NAME_TD} !bg-slate-100 dark:!bg-slate-800`}>合計</td>
              {cols.map(([h, k]) => <td key={h} className={TD}>{totals(rows, k)}</td>)}
            </tr>
          </tfoot>
        </table>
      </ScrollTable>
    </section>
  )
}

const batTotals = (rows, k) => (DERIVED[k] ? DERIVED[k]({ at_bats: sum(rows, 'at_bats'), hits: sum(rows, 'hits') }) : sum(rows, k))
const pitTotals = (rows, k) => {
  const outs = rows.reduce((a, r) => a + ipToOuts(r.innings_pitched), 0)
  if (k === 'innings_pitched') return outsToIp(outs)
  if (DERIVED[k]) return DERIVED[k]({ innings_pitched: outsToIp(outs), earned_runs: sum(rows, 'earned_runs'), walks: sum(rows, 'walks'), hits_allowed: sum(rows, 'hits_allowed') })
  return sum(rows, k)
}

// 人工登錄的單場打擊／投球表（某一隊）；資料來源是 /api/cpbl/game-stats（batting_stats／pitching_stats）
export function ManualStatTables({ d, team }) {
  return (
    <div className="space-y-4 text-slate-800 dark:text-slate-100">
      <StatTable title={`${team}　打擊`} rows={d.batters.filter((b) => b.team === team)} cols={BAT} kind="bat" totals={batTotals} />
      <StatTable title={`${team}　投球`} rows={d.pitchers.filter((p) => p.team === team)} cols={PIT} kind="pit" totals={pitTotals} />
    </div>
  )
}
