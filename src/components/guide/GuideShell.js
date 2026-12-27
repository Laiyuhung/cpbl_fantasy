// 使用教學頁面共用的外框：窄欄置中，上方有回目錄與回首頁／登入的連結。
// 外框是伺服器元件（教學頁維持靜態產生）。免登入也能看（登入判斷與深淺色主題由全站的 guard.js 處理）；
// 右側的連結由 AuthAwareLinks 在掛載後依登入狀態決定（已登入不顯示「登入」）。
import Link from 'next/link'
import AuthAwareLinks from '@/components/AuthAwareLinks'
import ScrollToHash from '@/components/guide/ScrollToHash'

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
        <AuthAwareLinks variant="guide" />
      </nav>
      <ScrollToHash />
      {children}
    </div>
  )
}
