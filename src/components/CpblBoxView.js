'use client'

// 一場比賽的官網數據畫面（逐局比分、逐局打席記錄、打者／投手數據統計）。
// 後台「官網比賽數據」頁與一般使用者的「中職賽程」共用；資料來自 /api/cpbl/live（只讀資料庫）。
import { useEffect, useRef, useState } from 'react'
import { ManualStatTables } from '@/components/CpblGameStatsView'
import { Spinner, SkeletonRows } from '@/components/ui/Spinner'

// 可左右移動的表格（表格比容器寬時才有作用）：
//   · 手機：手指左右滑（原生）  · 電腦：滑鼠按住拖曳、觸控板橫向滑、Shift＋滾輪、或點兩側的 ‹ › 按鈕
//   · 常駐可見的捲軸，加上「左右滑動／拖曳看更多」提示
export function ScrollTable({ children }) {
  const ref = useRef(null)
  const drag = useRef(null)
  const [pos, setPos] = useState({ left: false, right: false })
  const check = () => { const e = ref.current; if (e) setPos({ left: e.scrollLeft > 4, right: e.scrollWidth - e.clientWidth - e.scrollLeft > 4 }) }
  useEffect(() => { check(); window.addEventListener('resize', check); return () => window.removeEventListener('resize', check) }, [])
  const nudge = (dir) => ref.current?.scrollBy({ left: dir * Math.max(160, ref.current.clientWidth * 0.6), behavior: 'smooth' })
  const onDown = (e) => { if (e.pointerType !== 'mouse' || e.button !== 0) return; drag.current = { x: e.clientX, left: ref.current.scrollLeft, moved: false } }
  const onMove = (e) => {
    const d = drag.current; if (!d) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) < 4) return
    if (!d.moved) { d.moved = true; ref.current.setPointerCapture?.(e.pointerId); ref.current.style.cursor = 'grabbing'; ref.current.style.userSelect = 'none' }
    ref.current.scrollLeft = d.left - dx
  }
  const onUp = (e) => { if (!drag.current) return; ref.current.releasePointerCapture?.(e.pointerId); ref.current.style.cursor = ''; ref.current.style.userSelect = ''; drag.current = null }
  const can = pos.left || pos.right
  const arrow = 'absolute top-1/2 z-20 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-cyan-500/40 bg-slate-900/85 text-lg font-black text-cyan-300 shadow-lg backdrop-blur hover:bg-cyan-500 hover:text-slate-950'
  return (
    <div className="relative">
      <div ref={ref} data-testid="scroll-table" onScroll={check} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        className={`overflow-x-auto overscroll-x-contain rounded-lg pb-2 [-webkit-overflow-scrolling:touch] [scrollbar-width:thin] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-track]:bg-slate-500/15 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-cyan-500/60 ${can ? 'cursor-grab' : ''}`}
        style={{ touchAction: 'pan-x pan-y' }}>{children}</div>
      {pos.left && <button type="button" data-testid="scroll-left" aria-label="向左捲動" onClick={() => nudge(-1)} className={`${arrow} left-1`}>‹</button>}
      {pos.right && <button type="button" data-testid="scroll-right" aria-label="向右捲動" onClick={() => nudge(1)} className={`${arrow} right-1`}>›</button>}
      {can && <div data-testid="scroll-hint" className="mt-0.5 text-center text-[11px] text-slate-400">← 左右滑動／拖曳看更多 →</div>}
    </div>
  )
}

// 每局打席結果的顏色：安打類（含全壘打、場內全壘打「內全」、場地安打）＋RBI 紅色、保送類（四壞／故四／死球）與犧牲打類（犧短／犧飛／犧短誤／界犧飛）黃色、其餘（出局、野選、失誤…）灰色
const HIT_RESULTS = new Set(['一安', '二安', '三安', '內安', '場安', '場二', '全打', '內全'])
const WALK_RESULTS = new Set(['四壞', '故四', '死球'])
const isYellow = (r) => WALK_RESULTS.has(r) || r.includes('犧') // 保送類＋所有犧牲打（犧短、犧飛、犧短誤、界犧飛…）
const resultClass = (r) => (HIT_RESULTS.has(r) ? 'font-black text-red-500 dark:text-red-400' : isYellow(r) ? 'font-bold text-yellow-600 dark:text-yellow-300' : 'text-slate-400 dark:text-slate-500')
const RBI_BADGE = 'rounded bg-red-500 text-white'

const BADGE = 'ml-1.5 inline-block rounded px-1.5 py-0.5 align-middle text-[11px] font-black leading-none'
const DECISION_BADGE = 'ml-1.5 inline-block min-w-[1.5rem] rounded-md px-2 py-1 text-center align-middle text-sm font-black leading-none shadow-md'
const DECISION_STYLE = {
  W: 'bg-emerald-500 text-white',
  L: 'bg-rose-500 text-white',
  S: 'bg-sky-500 text-white',
  H: 'bg-amber-400 text-slate-900',
}

// 打者／投手表的數據欄（官網資料裡有的都列出來，所以表格會比視窗寬，需要左右滑動）
const avg3 = (v) => (v === null || v === undefined ? '–' : v.toFixed(3).replace(/^0/, ''))
const BAT_COLS = [
  ['打席', (b) => b.plate_appearances], ['打數', (b) => b.at_bats], ['得分', (b) => b.runs], ['安打', (b) => b.hits], ['打點', (b) => b.rbis],
  ['二安', (b) => b.doubles], ['三安', (b) => b.triples], ['全壘打', (b) => b.home_runs], ['壘打數', (b) => b.total_bases],
  ['四壞', (b) => b.walks], ['故四', (b) => b.ibb], ['死球', (b) => b.hbp], ['三振', (b) => b.strikeouts],
  ['犧短', (b) => b.sacrifice_bunts], ['犧飛', (b) => b.sacrifice_flies], ['雙殺', (b) => b.double_plays],
  ['盜壘', (b) => b.stolen_bases], ['盜失', (b) => b.caught_stealing], ['失誤', (b) => b.errors], ['打擊率', (b) => avg3(b.season_avg)],
]
const PIT_COLS = [
  ['局數', (p) => p.innings_pitched], ['被安打', (p) => p.hits_allowed], ['三振', (p) => p.strikeouts], ['四壞', (p) => p.walks], ['失分', (p) => p.runs_allowed], ['自責', (p) => p.earned_runs], ['球數', (p) => p.pitches_thrown],
  ['面對打者', (p) => p.batters_faced], ['好球數', (p) => p.strikes_thrown], ['被全壘打', (p) => p.home_runs_allowed], ['故四', (p) => p.ibb], ['死球', (p) => p.hbp], ['暴投', (p) => p.wild_pitches], ['投手犯規', (p) => p.balks], ['球速', (p) => p.max_speed ?? '–'],
]

// 左邊固定（棒次／順序 + 球員名字），往右滑看數據時還看得到是誰；固定的格子需要不透明背景
const STICK_1 = 'sticky left-0 z-10 w-9 min-w-[2.25rem] whitespace-nowrap bg-inherit sm:w-12 sm:min-w-[3rem]'
const STICK_2 = 'sticky left-9 z-10 w-24 min-w-[6rem] max-w-[6rem] whitespace-nowrap bg-inherit shadow-[2px_0_0_0_rgba(100,116,139,0.3)] sm:left-12 sm:w-28 sm:min-w-[7rem] sm:max-w-[7rem]'
// 打者表的第三個固定欄（守位）：固定欄的寬度要固定，後面欄位的 left 才對得上（sm 以上 3rem + 7rem = left-40）。
// 手機太窄，只固定「棒次＋打者」（2.25rem + 6rem），守位從 sm 起才固定；陰影只放在最後一個固定欄
const STICK_2_NOSHADOW = 'sticky left-9 z-10 w-24 min-w-[6rem] max-w-[6rem] whitespace-nowrap bg-inherit max-sm:shadow-[2px_0_0_0_rgba(100,116,139,0.3)] sm:left-12 sm:w-28 sm:min-w-[7rem] sm:max-w-[7rem]'
const STICK_3 = 'whitespace-nowrap bg-inherit sm:sticky sm:left-40 sm:z-10 sm:w-24 sm:min-w-[6rem] sm:shadow-[2px_0_0_0_rgba(100,116,139,0.3)]'
const HEAD_BG = 'bg-slate-100 dark:bg-slate-800'
const TH = 'px-2 py-1.5 text-right font-bold first:text-left'
const TD = 'px-2 py-1.5 text-right font-mono tabular-nums first:text-left first:font-sans first:font-semibold'


// 出局數（●＝已有幾人出局）
function OutDots({ n }) {
  return <span className="inline-flex gap-[3px]" title={`${n} 人出局`}>{[0, 1, 2].map((i) => <span key={i} className={`h-1 w-1 rounded-full ${i < n ? 'bg-rose-500' : 'bg-slate-400/40'}`} />)}</span>
}
// 壘包（有人的壘填色）：二壘在上、三壘在左、一壘在右
function Diamond({ bases }) {
  const cls = (on) => (on ? 'fill-amber-400 stroke-amber-500' : 'fill-transparent stroke-slate-400/60')
  return (
    <svg viewBox="0 0 24 20" className="h-3 w-[14px]" aria-hidden="true">
      <rect x="9" y="1" width="6" height="6" transform="rotate(45 12 4)" className={cls(bases.second)} strokeWidth="1.2" />
      <rect x="2.5" y="8" width="6" height="6" transform="rotate(45 5.5 11)" className={cls(bases.third)} strokeWidth="1.2" />
      <rect x="15.5" y="8" width="6" height="6" transform="rotate(45 18.5 11)" className={cls(bases.first)} strokeWidth="1.2" />
    </svg>
  )
}
const basesText = (b) => ([b.first && '一壘', b.second && '二壘', b.third && '三壘'].filter(Boolean).join('、') || '無人上壘')

// 點打席格子後顯示的細節：局面（打前／打後出局、壘上）、結果、打點、完整轉播文字
function PaDetail({ pick, onClose }) {
  const { a, name } = pick
  return (
    <div data-testid="pa-detail" className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="font-black">{a.inning} 局{a.half === 'top' ? '上' : '下'}・{name}{a.pitcher && <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">對 {a.pitcher}（{a.pitchCount} 球）</span>}</div>
        <button type="button" onClick={onClose} className="shrink-0 rounded-full px-2 text-slate-400 hover:bg-slate-500/20" aria-label="關閉">✕</button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded-md bg-slate-500/15 px-2 py-1 font-black ${resultClass(a.result)}`}>{a.result}</span>
        <span className="flex items-center gap-1.5 rounded-md bg-slate-500/15 px-2 py-1">壘上 <Diamond bases={a.bases} />{basesText(a.bases)}</span>
        <span className="flex items-center gap-1.5 rounded-md bg-slate-500/15 px-2 py-1"><OutDots n={a.outsAfter} />{a.outsAfter} 出局</span>
        {a.rbi > 0 && <span className={`${RBI_BADGE} px-2 py-1 font-black`}>{a.rbi}RBI</span>}
        {a.runsScored > 0 && <span className="rounded-md bg-slate-500/15 px-2 py-1">{a.runsScored} 人得分</span>}
      </div>
      {a.text && <p className="mt-2 whitespace-pre-line text-slate-700 dark:text-slate-200">{a.text}</p>}
    </div>
  )
}

// 資料來源標籤
const twFetched = (iso) => new Date(iso).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
function SourceTag({ tone, children }) {
  const cls = tone === 'manual' ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300' : tone === 'sim' ? 'bg-amber-400/15 text-amber-700 dark:text-amber-300' : tone === 'none' ? 'bg-slate-500/15 text-slate-600 dark:text-slate-300' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
  return <span data-testid="source-tag" className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold ${cls}`}>資料來源：{children}</span>
}

// 一場比賽的資料載入＋顯示（中職賽程視窗、後台官網比賽數據共用）。
//   · 逐局記錄只來自官網抓取（cpbl_game_boxscores），沒有抓就顯示「未抓取官網資料」
//   · 數據統計：有人工登錄（batting_stats／pitching_stats）用人工登錄的，沒有才用官網抓取的
//   game：{ year, kindCode, gameNo, uuid, away, home, awayScore, homeScore }；withLive=false 時不查官網資料（後台判斷為尚未抓取）
// 點開比賽後、資料還沒回來時：明顯的轉圈＋說明，下面用骨架預告「逐局比分、打者表」的版面（以前只有一行淡灰色小字，像沒點到）
function BoxLoading() {
  return (
    <div role="status" aria-live="polite" data-testid="box-loading" className="space-y-5">
      <div className="flex items-center justify-center gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-3 text-sm font-bold text-cyan-800 dark:text-cyan-200">
        <Spinner size="sm" />正在讀取比賽數據…
      </div>
      <SkeletonRows rows={3} />
      <SkeletonRows rows={5} />
    </div>
  )
}

export function CpblGameDetail({ game, withLive = true }) {
  const [st, setSt] = useState({ loading: true, d: null, manual: null })
  useEffect(() => {
    let off = false
    setSt({ loading: true, d: null, manual: null })
    const getJson = (u) => fetch(u).then((r) => r.json()).catch(() => null)
    Promise.all([
      withLive ? getJson(`/api/cpbl/live?year=${game.year}&kindCode=${game.kindCode}&gameSno=${game.gameNo}`) : null,
      game.uuid ? getJson(`/api/cpbl/game-stats?uuid=${game.uuid}${(typeof window!=='undefined'&&window.location.pathname.match(/\/league\/([0-9a-f-]{36})/i))?'&league_id='+window.location.pathname.match(/\/league\/([0-9a-f-]{36})/i)[1]:''}`) : null,
    ]).then(([live, man]) => { if (!off) setSt({ loading: false, d: live?.success ? live : null, manual: man?.success ? man : null }) })
    return () => { off = true }
  }, [game.year, game.kindCode, game.gameNo, game.uuid, withLive])
  if (st.loading) return <BoxLoading />
  if (!st.d && !st.manual) return <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">這場比賽沒有官網抓取資料，也沒有人工登錄的數據。</div>
  return <CpblBoxView d={st.d} manual={st.manual} game={game} />
}

export default function CpblBoxView({ d, manual = null, game = null }) {
  const [side, setSide] = useState(1) // 1＝客隊、2＝主隊：兩隊用按鈕切換，一次只看一隊
  const [pick, setPick] = useState(null) // 點到的打席 { key, a, name }
  const [view, setView] = useState('log') // log＝逐局記錄（每局打席結果）、stats＝數據統計（打者／投手統計欄）；兩者分開顯示
  const away = d?.away ?? { teamCode: 'away', teamName: game?.away ?? '客隊', visitingHomeType: 1, innings: [], runs: game?.awayScore ?? '–', hits: '', errors: '' }
  const home = d?.home ?? { teamCode: 'home', teamName: game?.home ?? '主隊', visitingHomeType: 2, innings: [], runs: game?.homeScore ?? '–', hits: '', errors: '' }
  const batters = d?.batters ?? []
  const pitchers = d?.pitchers ?? []
  const inn = Math.max(9, away.innings.length, home.innings.length)
  const batInn = Math.max(inn, ...batters.flatMap((b) => b.atBats.map((a) => a.inning)))
  const noLog = <div data-testid="no-log" className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm font-semibold text-slate-500 dark:border-slate-600 dark:text-slate-400">未抓取官網資料</div>
  const line = (t) => (
    <tr key={t.teamCode} className="border-t border-slate-100 dark:border-white/5">
      <td className="px-2 py-1.5 text-left font-semibold">{t.teamName}</td>
      {Array.from({ length: inn }, (_, i) => <td key={i} className="px-2 py-1.5 text-center font-mono">{t.innings[i] ?? ''}</td>)}
      <td className="px-2 py-1.5 text-center font-mono font-black text-cyan-600 dark:text-cyan-300">{t.runs}</td><td className="px-2 py-1.5 text-center font-mono">{t.hits}</td><td className="px-2 py-1.5 text-center font-mono">{t.errors}</td>
    </tr>
  )
  return (
    <div data-testid="box-body" className="space-y-5 text-sm text-slate-800 dark:text-slate-100">
      {d?.sim && <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs font-bold text-amber-700 dark:text-amber-300">模擬比賽：逐局比分與打席記錄是依登錄成績推算的測試資料，不是真實比賽。</div>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        {d && <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 font-bold text-emerald-700 dark:text-emerald-300">{d.statusText}</span>}
        {d?.field && <span>{d.field}</span>}
        {d?.stored?.fetchedAt && <span data-testid="fetched-at">資料更新於 {new Date(d.stored.fetchedAt).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}{d.stored.finished ? '（比賽已結束，不再更新）' : '（比賽進行中，每 5 分鐘更新）'}</span>}
        {d?.winningPitcher && <span>勝投 {d.winningPitcher}</span>}{d?.losingPitcher && <span>敗投 {d.losingPitcher}</span>}{d?.savePitcher && <span>救援 {d.savePitcher}</span>}
      </div>
      <ScrollTable><table className="w-full min-w-[36rem] text-xs sm:text-sm">
        <thead className="bg-slate-50 text-slate-500 dark:bg-white/5 dark:text-slate-400"><tr><th className="px-2 py-1.5 text-left">&nbsp;</th>{Array.from({ length: inn }, (_, i) => <th key={i} className="px-2 py-1.5 text-center">{i + 1}</th>)}<th className="px-2 py-1.5 text-center">R</th><th className="px-2 py-1.5 text-center">H</th><th className="px-2 py-1.5 text-center">E</th></tr></thead>
        <tbody>{line(away)}{line(home)}</tbody>
      </table></ScrollTable>
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-white/5">
        {[away, home].map((tm) => (
          <button key={tm.teamCode} type="button" role="tab" aria-selected={side === tm.visitingHomeType} data-testid={`team-${tm.visitingHomeType}`} onClick={() => { setSide(tm.visitingHomeType); setPick(null) }}
            className={`rounded-lg px-3 py-2 text-sm font-bold transition-colors ${side === tm.visitingHomeType ? 'bg-cyan-500 text-slate-950 shadow' : 'text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-white/10'}`}>
            <span className="mr-1.5 text-[11px] font-semibold opacity-70">{tm.visitingHomeType === 1 ? '客' : '主'}</span>{tm.teamName}
          </button>
        ))}
      </div>
      <div role="tablist" className="flex flex-wrap items-center gap-2">
        {[['log', '逐局記錄'], ['stats', '數據統計']].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} data-testid={`view-${k}`} onClick={() => { setView(k); setPick(null) }}
            className={`rounded-full border px-4 py-1.5 text-sm font-bold transition-colors ${view === k ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-400 dark:hover:bg-white/5'}`}>{label}</button>
        ))}
        <span className="ml-auto flex flex-wrap gap-1.5">
          {view === 'log'
            ? (d ? <SourceTag tone="official">官網抓取{d.stored?.fetchedAt ? `（${twFetched(d.stored.fetchedAt)}）` : ''}</SourceTag> : <SourceTag tone="none">無（未抓取官網）</SourceTag>)
            : manual ? <SourceTag tone="manual">人工登錄</SourceTag>
            : d ? <SourceTag tone="official">官網抓取</SourceTag> : null}
        </span>
        {view === 'log' && d && <span data-testid="legend" className="text-[11px] text-slate-400">圓點＝打席開始時的出局數｜菱形＝壘上有人｜結果右下的紅色數字＝該打席的打點（RBI）｜點格子看轉播文字</span>}
      </div>
      {[side === 1 ? away : home].map((t) => (
        <div key={t.teamCode} className="space-y-3">
          {view === 'log' && !d && noLog}
          {view === 'stats' && manual && <ManualStatTables d={manual} team={(t.visitingHomeType === 1 ? game?.away : game?.home) ?? t.teamName} />}
          {view === 'stats' && !manual && !d && <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm font-semibold text-slate-500 dark:border-slate-600 dark:text-slate-400">尚無數據（沒有人工登錄，也未抓取官網資料）</div>}
          {d && !(view === 'stats' && manual) && <><ScrollTable><table className={`w-full text-xs sm:text-sm ${view === 'log' ? 'min-w-[40rem]' : 'min-w-[56rem]'}`}>
            <thead className="text-slate-500 dark:text-slate-400"><tr className={HEAD_BG}><th className={`${TH} ${STICK_1}`}>棒次</th><th className={`${TH} ${STICK_2_NOSHADOW} !text-left`}>打者</th><th className={`${TH} ${STICK_3} !text-left`}>守位</th>{view === 'log' ? Array.from({ length: batInn }, (_, i) => <th key={`i${i}`} className="px-1 py-1.5 text-center font-bold">{i + 1}</th>) : BAT_COLS.map(([h]) => <th key={h} className={`${TH} whitespace-nowrap`}>{h}</th>)}</tr></thead>
            <tbody>{batters.filter((b) => b.visitingHomeType === t.visitingHomeType).map((b) => (
              <tr key={b.playerCode} data-testid="batter" data-order={b.battingOrder ?? ''} className={`border-t border-slate-100 dark:border-white/5 ${b.starter ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-800'}`}>
                <td className={`${TD} ${STICK_1} text-slate-500`}>{b.starter ? b.battingOrder ?? '' : ''}</td>
                <td className={`${TD} ${STICK_2_NOSHADOW} !text-left ${b.starter ? '' : 'pl-5'}`}>{b.name}</td>
                <td className={`${TD} ${STICK_3} !text-left text-xs text-slate-500 dark:text-slate-400`}>{b.positions.join(' → ')}</td>
                {view === 'log' ? (Array.from({ length: batInn }, (_, i) => {
                  const rs = b.atBats.map((x, idx) => ({ x, key: `${b.playerCode}-${idx}` })).filter(({ x }) => x.inning === i + 1)
                  return (
                    <td key={`i${i}`} data-testid="inning-cell" className="min-w-[5rem] px-1 py-1 text-center align-top text-xs sm:text-sm">
                      {rs.map(({ x, key }) => (
                        <button key={key} type="button" data-testid="pa" data-key={key} onClick={() => setPick(pick?.key === key ? null : { key, a: x, name: b.name })}
                          className={`relative block w-full rounded-md px-1 pb-1 pt-1 text-center hover:bg-cyan-500/10 ${pick?.key === key ? 'bg-cyan-500/15 ring-1 ring-cyan-400' : ''} ${rs.length > 1 ? 'border-t border-slate-500/20 first:border-t-0' : ''}`}>
                          <div className="flex justify-center">
                            <span className={`relative inline-block whitespace-nowrap ${resultClass(x.result)}`}>
                              {x.result}
                              {x.rbi > 0 && <span data-testid="rbi" title={`${x.rbi} 分打點（RBI）`} aria-label={`${x.rbi}RBI`} className="pointer-events-none absolute -bottom-1 -right-3.5 inline-flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-red-600 px-[3px] text-[10px] font-black leading-none text-white shadow ring-1 ring-red-300/40 dark:bg-red-500 dark:ring-red-950">{x.rbi}</span>}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-col items-center gap-px"><Diamond bases={x.bases} /><OutDots n={x.outsBefore} /></div>
                        </button>
                      ))}
                    </td>
                  )
                })
                ) : BAT_COLS.map(([h, f]) => <td key={h} className={TD}>{f(b)}</td>)}</tr>
            ))}</tbody>
          </table></ScrollTable>
          {view === 'log' && pick && <PaDetail pick={pick} onClose={() => setPick(null)} />}
          {view === 'stats' && <ScrollTable><table className="w-full min-w-[58rem] text-xs sm:text-sm">
            <thead className="text-slate-500 dark:text-slate-400"><tr className={HEAD_BG}><th className={`${TH} ${STICK_1}`}>順序</th><th className={`${TH} ${STICK_2} !text-left`}>投手</th>{PIT_COLS.map(([h]) => <th key={h} className={`${TH} whitespace-nowrap`}>{h}</th>)}</tr></thead>
            <tbody>{pitchers.filter((p) => p.visitingHomeType === t.visitingHomeType).map((p) => (
              <tr key={p.playerCode} data-testid="pitcher" className="border-t border-slate-100 bg-white dark:border-white/5 dark:bg-slate-900"><td className={`${TD} ${STICK_1} text-slate-500`}>{p.order}</td><td className={`${TD} ${STICK_2} !text-left`}>{p.name}<span className={`${BADGE} bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300`}>{p.role}</span>{[p.decision, p.save && 'S', p.hold && 'H'].filter(Boolean).map((x) => <span key={x} data-testid="decision" className={`${DECISION_BADGE} ${DECISION_STYLE[x]}`}>{x}</span>)}</td>{PIT_COLS.map(([h, f]) => <td key={h} className={TD}>{f(p)}</td>)}</tr>
            ))}</tbody>
          </table></ScrollTable>}</>}
        </div>
      ))}
    </div>
  )
}

