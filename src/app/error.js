'use client'

import StatusPage, { STATUS_PRIMARY_BTN, STATUS_GHOST_BTN } from '@/components/StatusPage'

// 頁面元件丟出未預期例外時顯示（取代 Next.js 預設的英文錯誤畫面）。
// 只顯示中文說明：不印出 error.message 或堆疊，避免洩漏內部細節；詳細內容在瀏覽器 console 與伺服器 log。
export default function ErrorPage({ reset }) {
  return (
    <StatusPage
      title="頁面發生錯誤"
      actions={(
        <>
          <button type="button" onClick={() => reset()} className={STATUS_PRIMARY_BTN}>重新整理</button>
          <a href="/home" className={STATUS_GHOST_BTN}>回首頁</a>
        </>
      )}
    >
      <p>很抱歉，這個頁面發生了預期之外的問題。</p>
      <p className="text-sm text-slate-500 dark:text-slate-400">請按「重新整理」再試一次；如果一直發生，請稍後再回來。</p>
    </StatusPage>
  )
}
