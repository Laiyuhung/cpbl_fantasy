// 聯盟總覽頁共用的定義與小元件（顏色皆有深色／淺色兩套）。

import { SCORING_TYPE_INFO } from '@/lib/shared/scoringTypes'


// ── 樣式常數 ─────────────────────────────────────────────
export const SURFACE = 'bg-white border border-slate-200 dark:bg-slate-900/70 dark:border-slate-800 rounded-2xl'
export const PRIMARY_BUTTON = 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold shadow-lg shadow-cyan-500/25 transition-all'
export const GHOST_BUTTON = 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 dark:bg-slate-800/60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 font-semibold transition-all'

// ── 聯盟狀態 ─────────────────────────────────────────────
export const LEAGUE_STATUS_META = {
  'pre-draft': { label: '選秀前', dot: 'bg-amber-400', chip: 'bg-amber-500/15 text-amber-800 border-amber-500/40 dark:text-amber-300 dark:border-amber-500/30' },
  'drafting now': { label: '選秀進行中', dot: 'bg-amber-400 animate-pulse', chip: 'bg-amber-500/15 text-amber-800 border-amber-500/40 dark:text-amber-300 dark:border-amber-500/30' },
  'post-draft & pre-season': { label: '選秀完成・季前', dot: 'bg-sky-400', chip: 'bg-sky-500/15 text-sky-800 border-sky-500/40 dark:text-sky-300 dark:border-sky-500/30' },
  'pre-season': { label: '季前', dot: 'bg-sky-400', chip: 'bg-sky-500/15 text-sky-800 border-sky-500/40 dark:text-sky-300 dark:border-sky-500/30' },
  'in season': { label: '賽季進行中', dot: 'bg-emerald-400 animate-pulse', chip: 'bg-emerald-500/15 text-emerald-800 border-emerald-500/40 dark:text-emerald-300 dark:border-emerald-500/30' },
  'playoffs': { label: '季後賽', dot: 'bg-cyan-400 animate-pulse', chip: 'bg-cyan-500/15 text-cyan-800 border-cyan-500/40 dark:text-cyan-300 dark:border-cyan-500/30' },
  'post-season': { label: '季後賽', dot: 'bg-cyan-400 animate-pulse', chip: 'bg-cyan-500/15 text-cyan-800 border-cyan-500/40 dark:text-cyan-300 dark:border-cyan-500/30' },
  'finished': { label: '已結束', dot: 'bg-slate-400', chip: 'bg-slate-500/20 text-slate-700 border-slate-500/40 dark:text-slate-300 dark:border-slate-500/30' },
}
export const getStatusMeta = (status) =>
  LEAGUE_STATUS_META[status] || { label: status || '未知', dot: 'bg-slate-400', chip: 'bg-slate-500/20 text-slate-700 border-slate-500/40 dark:text-slate-300 dark:border-slate-500/30' }

// ── 週次類型 ─────────────────────────────────────────────
export const WEEK_TYPE_META = {
  regular_season: { label: '例行賽', cls: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300' },
  playoffs: { label: '季後賽', cls: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300' },
  makeup: { label: '補賽週', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' },
  preparation: { label: '準備週', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700/40 dark:text-slate-300' },
}
export const getWeekTypeMeta = (type) =>
  WEEK_TYPE_META[type] || { label: type || '—', cls: 'bg-slate-100 text-slate-600 dark:bg-slate-700/40 dark:text-slate-300' }

// 資料庫存的週次／賽事名稱是英文（Week 3、Semifinal、Makeup Week…），顯示時翻成中文。
// 認不得的名稱原樣顯示，不會出錯。
export function translateWeekLabel(label) {
  if (!label) return label
  return String(label)
    .replace(/^Week\s+(\d+)$/i, '第 $1 週')
    .replace(/^Playoff Week\s+(\d+)$/i, '季後賽第 $1 週')
    .replace(/^Makeup Week$/i, '補賽週')
    .replace(/^Makeup Preparation Week$/i, '補賽準備週')
    .replace(/^Preparation Week$/i, '準備週')
    .replace(/^Playoff\s+(\d+)$/i, '季後賽第 $1 輪')
    .replace(/\bQuarterfinals?\b/i, '八強賽')
    .replace(/\bSemifinals?\b/i, '四強賽')
    .replace(/\bFinals?\b/i, '冠軍賽')
    .replace(/^Round\s+(\d+)$/i, '第 $1 輪')
}

// ── 計分方式 ─────────────────────────────────────────────
export const SCORING_TYPE_LABELS = {
  'Head-to-Head': SCORING_TYPE_INFO['Head-to-Head'].short,
  'Head-to-Head One Win': SCORING_TYPE_INFO['Head-to-Head One Win'].short,
  'Head-to-Head Fantasy Points': SCORING_TYPE_INFO['Head-to-Head Fantasy Points'].short,
}

// ── 日期格式 ─────────────────────────────────────────────
// 資料庫的日期是 'YYYY-MM-DD'，直接拆字串避免時區造成差一天
export function formatMonthDay(dateStr) {
  if (!dateStr) return ''
  const [, m, d] = String(dateStr).slice(0, 10).split('-')
  return `${Number(m)}/${Number(d)}`
}
export function formatWeekRange(week) {
  if (!week) return ''
  return `${formatMonthDay(week.week_start)} – ${formatMonthDay(week.week_end)}`
}
export function formatDateTime(value) {
  if (!value) return ''
  return new Date(value).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

// ── 小元件 ───────────────────────────────────────────────
export function SectionHeading({ children, aside, accent = 'bg-cyan-500' }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 className="flex items-center gap-2.5 text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-wide">
        <span className={`w-1.5 h-5 rounded-full ${accent}`}></span>
        {children}
      </h2>
      {aside}
    </div>
  )
}

export function TeamAvatar({ name, highlight = false, size = 'md' }) {
  const sizeCls = size === 'sm' ? 'w-7 h-7 text-xs' : size === 'lg' ? 'w-11 h-11 text-base' : 'w-9 h-9 text-sm'
  return (
    <span className={`shrink-0 rounded-full flex items-center justify-center font-black ${sizeCls} ${highlight
      ? 'bg-gradient-to-br from-cyan-400 to-sky-600 text-white'
      : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200'}`}>
      {(name || '?').charAt(0).toUpperCase()}
    </span>
  )
}

export function RankBadge({ rank, size = 'md' }) {
  const sizeCls = size === 'sm' ? 'w-6 h-6 text-[11px]' : 'w-8 h-8 text-sm'
  const tone = rank === 1
    ? 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40'
    : rank === 2
      ? 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-400/20 dark:text-slate-200 dark:border-slate-400/40'
      : rank === 3
        ? 'bg-orange-100 text-orange-700 border-orange-300 dark:bg-orange-600/20 dark:text-orange-300 dark:border-orange-600/40'
        : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800/60 dark:text-slate-400 dark:border-slate-700'
  return (
    <span className={`shrink-0 inline-flex items-center justify-center rounded-full border font-bold tabular-nums ${sizeCls} ${tone}`}>
      {rank ?? '–'}
    </span>
  )
}

export function EmptyState({ icon = '⚾', title, description }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40">
      <div className="w-12 h-12 mb-3 rounded-2xl bg-cyan-500/10 text-2xl flex items-center justify-center">{icon}</div>
      <p className="font-bold text-slate-600 dark:text-slate-300">{title}</p>
      {description && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{description}</p>}
    </div>
  )
}

export function LoadingBlock({ label = '載入中…', height = 'h-40' }) {
  return (
    <div className={`${height} flex flex-col items-center justify-center gap-3 rounded-2xl border bg-white/60 border-slate-200 dark:bg-slate-900/40 dark:border-slate-800`}>
      <div className="w-8 h-8 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
      <span className="text-sm text-slate-500 dark:text-slate-400">{label}</span>
    </div>
  )
}

// 連勝/連敗標籤：維持 W3 / L2 / T1 的寫法
export function StreakChip({ streak }) {
  const match = /^([WLT])(\d+)$/.exec(String(streak || ''))
  if (!match) return <span className="text-slate-400">—</span>
  const [, type, count] = match
  const label = `${type}${count}`
  const tone = type === 'W'
    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
    : type === 'L'
      ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300'
      : 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
  return <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold whitespace-nowrap ${tone}`}>{label}</span>
}
