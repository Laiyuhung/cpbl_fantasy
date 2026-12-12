'use client'
// 歷史賽季頁共用的樣式與小工具（顏色皆有深色／淺色兩套）。
import { formatStatDisplayValue, extractStatAbbr } from '@/lib/shared/statDisplayFormat'

export const PANEL = 'overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70'
export const TH = 'whitespace-nowrap bg-slate-100 px-3 py-2.5 text-center text-xs font-black tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400'
export const WIN_CLASS = 'rounded-md bg-cyan-500/15 px-2 font-black text-cyan-700 dark:text-cyan-300'
export const LOSE_CLASS = 'text-slate-800 dark:text-slate-100'
export const CHIP = 'inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-bold text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300'

export function Panel({ title, description, right, children, testid }) {
  return (
    <section data-testid={testid} className={PANEL}>
      {(title || right) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 dark:border-white/10 sm:px-6">
          <div className="flex items-start gap-2.5">
            <span className="mt-1 h-5 w-1.5 shrink-0 rounded-full bg-cyan-500" />
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-white sm:text-lg">{title}</h2>
              {description && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">{description}</p>}
            </div>
          </div>
          {right}
        </header>
      )}
      {children}
    </section>
  )
}

export const managerLabel = (m) => m?.nickname || m?.name || '未知'

/** 勝率 .xxx（沒比過就是 -） */
export function fmtPct(wins, losses, ties) {
  const total = Number(wins) + Number(losses) + Number(ties)
  if (!total) return '-'
  const p = (Number(wins) + Number(ties) / 2) / total
  return p.toFixed(3).replace(/^0\./, '.')
}

export const fmtRecord = (w, l, t) => (w === null || w === undefined ? '-' : `${w}-${l}-${t}`)

/** 名次的文字：1 冠軍、2 亞軍、3 季軍，其餘「第 N 名」 */
export const rankText = (rank) => (!rank ? '—' : rank === 1 ? '冠軍' : rank === 2 ? '亞軍' : rank === 3 ? '季軍' : `第 ${rank} 名`)

/** 日期時間（台灣時間）M/D HH:mm */
export function fmtTime(value) {
  if (!value) return ''
  return new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}
export function fmtDay(value) {
  if (!value) return ''
  return new Date(value).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric' })
}

/** 各類別數值的顯示：沿用全站格式（.333、3.45、9.1），K/BB 的 999999 顯示 INF，出局數取整 */
export function formatCategoryValue(row, side) {
  const v = side === 'a' ? row.value_a : row.value_b
  if (v === null || v === undefined) return '-'
  const n = Number(v)
  if (row.col_name === 'p_k/bb' && n >= 999999) return 'INF'
  if (row.col_name === 'p_outs') return String(Math.round(n))
  const shown = formatStatDisplayValue(n, row.category_name)
  if (typeof shown === 'number') return Number.isInteger(shown) ? String(shown) : String(Number(shown.toFixed(2)))
  return String(shown)
}

export const categoryAbbr = (name) => extractStatAbbr(name)

export function Loading({ label = '載入中…' }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white/60 py-16 dark:border-white/10 dark:bg-slate-900/40">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
      <span className="text-sm text-slate-500 dark:text-slate-400">{label}</span>
    </div>
  )
}

export function Empty({ title, text }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900/40">
      <p className="font-bold text-slate-600 dark:text-slate-300">{title}</p>
      {text && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{text}</p>}
    </div>
  )
}
