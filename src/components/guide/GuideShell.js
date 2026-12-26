// 使用教學頁面共用的外框：窄欄置中，上方有回目錄與回首頁／登入的連結。
// 純伺服器元件。免登入也能看（登入判斷與深淺色主題由全站的 guard.js 處理）。
import Link from 'next/link'

export default function GuideShell({ children, crumb = null }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">
      <nav aria-label="教學導覽" className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm font-semibold">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-cyan-700 dark:text-cyan-300">
          <Link href="/guide" className="hover:underline">使用教學</Link>
          {crumb && (
            <>
              <span aria-hidden className="text-slate-400">/</span>
              <span className="min-w-0 truncate text-slate-600 dark:text-slate-300">{crumb}</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-4">
          <Link href="/home" className="text-slate-600 hover:underline dark:text-slate-300">回首頁</Link>
          <Link href="/login" className="text-slate-600 hover:underline dark:text-slate-300">登入</Link>
        </div>
      </nav>
      {children}
    </div>
  )
}
