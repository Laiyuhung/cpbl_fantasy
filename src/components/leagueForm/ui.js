'use client'
// 建立／編輯聯盟表單共用的版面元件（只負責外觀，不碰資料）。
import { translateWeekLabel } from '@/components/overview/shared'
import { SECTION_META } from './labels'
import { LoadingBlock } from '@/components/ui/Spinner'

export const INPUT =
  'w-full rounded-xl border bg-white dark:bg-slate-800/80 px-3 py-2.5 text-sm text-slate-900 dark:text-white ' +
  'border-slate-300 dark:border-white/10 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 focus:border-cyan-500 ' +
  'disabled:opacity-50 disabled:cursor-not-allowed transition-colors'
export const INPUT_INVALID = '!border-red-400 dark:!border-red-500/60 !bg-red-50 dark:!bg-red-500/10'

export const PRIMARY_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-6 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition-colors disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed'
export const GHOST_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'

const CARD = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 shadow-sm'

// 頁首
export function FormHero({ eyebrow, title, subtitle, children, help = null }) {
  return (
    <div className="relative overflow-hidden rounded-3xl border border-beige-300 bg-beige-100 p-5 sm:p-8 text-slate-900 shadow-sm dark:border-slate-800 dark:bg-slate-950 dark:text-white dark:shadow-xl">
      <div className="pointer-events-none absolute -top-24 -right-16 h-64 w-64 rounded-full bg-amber-400/25 blur-3xl dark:bg-cyan-500/20" />
      <div className="relative">
        {(eyebrow || help) && (
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">{eyebrow}</div>
            {help}
          </div>
        )}
        <h1 className="mt-1 text-2xl sm:text-4xl font-black tracking-tight">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-sm sm:text-base text-slate-600 dark:text-slate-300">{subtitle}</p>}
        {children && <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    </div>
  )
}

export function Chip({ children, tone = 'slate' }) {
  const tones = {
    slate: 'bg-beige-200 text-slate-800 border-beige-300 dark:bg-white/10 dark:text-slate-200 dark:border-white/15',
    cyan: 'bg-cyan-500/15 text-cyan-800 border-cyan-500/40 dark:text-cyan-200 dark:border-cyan-400/30',
    amber: 'bg-amber-500/15 text-amber-800 border-amber-500/40 dark:text-amber-200 dark:border-amber-400/30',
  }
  return <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${tones[tone]}`}>{children}</span>
}

// 桌面版左側的區塊目錄
export function SectionNav({ sectionKeys }) {
  return (
    <nav className="hidden lg:block sticky top-6 self-start">
      <div className="text-[11px] font-bold tracking-[0.15em] text-slate-500 mb-3 px-3">設定項目</div>
      <ul className="space-y-1">
        {sectionKeys.map((key, i) => (
          <li key={key}>
            <a
              href={`#section-${key}`}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-cyan-500/15 text-xs font-black text-cyan-600 dark:text-cyan-300">{i + 1}</span>
              {SECTION_META[key]?.title || key}
            </a>
          </li>
        ))}
        <li>
          <a href="#section-schedule" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white transition-colors">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-cyan-500/15 text-xs font-black text-cyan-600 dark:text-cyan-300">{sectionKeys.length + 1}</span>
            賽程預覽
          </a>
        </li>
      </ul>
    </nav>
  )
}

export function FormSection({ id, index, title, desc, children }) {
  return (
    <section id={`section-${id}`} className={`${CARD} scroll-mt-6 overflow-hidden`}>
      <header className="flex items-center gap-3 border-b border-slate-200 dark:border-white/10 px-4 sm:px-6 py-4">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500 text-sm font-black text-slate-950">{index}</span>
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">{title}</h2>
          {desc && <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">{desc}</p>}
        </div>
      </header>
      <div className="divide-y divide-slate-100 dark:divide-white/5">{children}</div>
    </section>
  )
}

export function FieldRow({ label, hint, locked, error, children }) {
  return (
    <div className="grid gap-2 px-4 sm:px-6 py-4 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:gap-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-slate-800 dark:text-slate-100">{label}</span>
          {locked && (
            <span className="rounded-full bg-slate-200 dark:bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">已鎖定</span>
          )}
        </div>
        {hint && <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p>}
      </div>
      <div className="min-w-0">
        {children}
        {error && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </div>
  )
}

export function Notice({ tone = 'info', children, className = '' }) {
  const tones = {
    info: 'border-cyan-200 bg-cyan-50 text-cyan-900 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-100',
    warn: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100',
    error: 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200',
  }
  return <div className={`rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed ${tones[tone]} ${className}`}>{children}</div>
}

// 底部固定的操作列
export function ActionBar({ messages, children }) {
  return (
    <div className="sticky bottom-0 z-30 -mx-4 sm:mx-0 border-t sm:border sm:rounded-2xl border-slate-200 dark:border-white/10 bg-white/90 dark:bg-slate-950/90 backdrop-blur px-4 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]">
      {messages}
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3">{children}</div>
    </div>
  )
}

export function SuccessOverlay({ title, text }) {
  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 p-10 text-center shadow-2xl">
        <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/15">
          <svg className="h-10 w-10 text-emerald-500" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
        </div>
        <h2 className="text-2xl font-black text-slate-900 dark:text-white">{title}</h2>
        <p className="mt-2 text-slate-500 dark:text-slate-400">{text}</p>
      </div>
    </div>
  )
}

// 整頁狀態（停用、沒權限…）
export function StateScreen({ tone = 'slate', title, text, actionHref = '/home', actionLabel = '回首頁', onAction }) {
  const ring = tone === 'red' ? 'bg-red-500/15 text-red-500' : 'bg-slate-500/15 text-slate-500'
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className={`${CARD} max-w-md w-full p-8 text-center`}>
        <div className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full ${ring}`}>
          <svg className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4c-.77-1.33-2.69-1.33-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" /></svg>
        </div>
        <h2 className="text-xl font-black text-slate-900 dark:text-white">{title}</h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{text}</p>
        {onAction ? (
          <button onClick={onAction} className={`${PRIMARY_BTN} mt-6`}>{actionLabel}</button>
        ) : (
          <a href={actionHref} className={`${PRIMARY_BTN} mt-6`}>{actionLabel}</a>
        )}
      </div>
    </div>
  )
}

// ── 賽程預覽 ─────────────────────────────────────────
const WEEK_KIND = {
  regular_season: { label: '例行賽', dot: 'bg-sky-400', chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300', row: '' },
  playoffs: { label: '季後賽', dot: 'bg-cyan-400', chip: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300', row: 'bg-cyan-50/60 dark:bg-cyan-500/5' },
  makeup: { label: '補賽週', dot: 'bg-amber-400', chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300', row: 'bg-amber-50/60 dark:bg-amber-500/5' },
  preparation: { label: '準備週', dot: 'bg-emerald-400', chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300', row: 'bg-emerald-50/60 dark:bg-emerald-500/5' },
}
const kindOf = (type) => WEEK_KIND[type] || WEEK_KIND.regular_season

const shortDate = (s) => {
  if (!s) return ''
  const parts = String(s).includes('-') ? String(s).split('-') : String(s).split('.')
  return parts.length === 3 ? `${parseInt(parts[1])}/${parseInt(parts[2])}` : s
}

export function SchedulePreviewCard({ state, error, rows = [], validationError }) {
  let body
  if (state === 'loading') body = <LoadingBlock label="載入賽程中…" height="h-28" bordered={false} />
  else if (state === 'error') body = <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
  else if (state === 'need-start') body = <p className="text-sm text-slate-500 dark:text-slate-400">請先選擇「開始計分日」，才能預覽賽程。</p>
  else if (state === 'empty') body = <p className="text-sm text-slate-500 dark:text-slate-400">這個日期範圍內沒有賽程資料。</p>
  else {
    body = (
      <>
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-white/5 text-left text-xs font-bold text-slate-500 dark:text-slate-400">
                <th className="px-3 sm:px-4 py-2">週次</th>
                <th className="px-3 sm:px-4 py-2 hidden sm:table-cell">類型</th>
                <th className="px-3 sm:px-4 py-2">開始</th>
                <th className="px-3 sm:px-4 py-2">結束</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((week, i) => {
                const k = kindOf(week.week_type)
                return (
                  <tr key={i} className={`border-t border-slate-100 dark:border-white/5 ${k.row}`}>
                    <td className="px-3 sm:px-4 py-2 font-semibold text-slate-800 dark:text-slate-100">
                      <span className="inline-flex items-center gap-2">
                        {translateWeekLabel(week.week_label)}
                        <span className={`sm:hidden h-2 w-2 rounded-full ${k.dot}`} />
                      </span>
                    </td>
                    <td className="px-3 sm:px-4 py-2 hidden sm:table-cell">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${k.chip}`}>{k.label}</span>
                    </td>
                    <td className="px-3 sm:px-4 py-2 tabular-nums text-slate-600 dark:text-slate-300">
                      <span className="sm:hidden">{shortDate(week.week_start)}</span>
                      <span className="hidden sm:inline">{week.week_start}</span>
                    </td>
                    <td className="px-3 sm:px-4 py-2 tabular-nums text-slate-600 dark:text-slate-300">
                      <span className="sm:hidden">{shortDate(week.week_end)}</span>
                      <span className="hidden sm:inline">{week.week_end}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 sm:hidden">
          {Object.values(WEEK_KIND).map((k) => (
            <span key={k.label} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${k.dot}`} />{k.label}</span>
          ))}
        </div>
        {validationError && <Notice tone="error" className="mt-3">❌ {validationError}</Notice>}
        <p className="mt-3 text-sm font-semibold text-slate-600 dark:text-slate-300">共 {rows.length} 週</p>
      </>
    )
  }
  return (
    <FormSection id="schedule" index="📅" title="賽程預覽" desc="依照上面的設定即時算出每週的日期">
      <div className="px-4 sm:px-6 py-4">{body}</div>
    </FormSection>
  )
}
