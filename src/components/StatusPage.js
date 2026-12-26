// 「找不到頁面」「發生錯誤」共用的置中卡片（外觀比照 /maintenance）。
// 純外觀、不連資料庫、不用 hooks：伺服器元件（not-found）與 client 元件（error）都能用；錯誤頁本身不能再出錯。

export const STATUS_PRIMARY_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-6 py-2.5 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition-colors'
export const STATUS_GHOST_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors'

export default function StatusPage({ code, title, children, actions }) {
  return (
    <div className="flex min-h-[80vh] items-center justify-center p-4">
      <div className="w-full max-w-xl">
        <div className="rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-8 sm:p-10 text-center shadow-xl">
          {code && <p className="mb-2 text-6xl font-black tracking-wider text-cyan-500">{code}</p>}
          <h1 className="mb-3 text-3xl sm:text-4xl font-black text-slate-900 dark:text-white">{title}</h1>
          <div className="mb-6 space-y-2 text-base text-slate-600 dark:text-slate-300">{children}</div>
          <div className="flex flex-col items-center gap-3 border-t border-slate-200 dark:border-white/10 pt-6 sm:flex-row sm:justify-center">
            {actions}
          </div>
        </div>
      </div>
    </div>
  )
}
