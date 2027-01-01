'use client'
// 手動登錄選秀的「登錄期限」醒目提示（#511）：期限前 7 天起、或已逾期且還沒送出時，顯示在狀態卡與登錄頁最上面。
// 邏輯在 lib/shared/manualDraftDeadline.js 的 deadlineBanner（純函式）。沒有要提示時什麼都不畫。
import { deadlineBanner } from '@/lib/shared/manualDraftDeadline'

const TONES = {
  warn: 'border-amber-500/60 bg-amber-500/15 text-amber-900 dark:text-amber-100',
  danger: 'border-red-500/60 bg-red-500/15 text-red-900 dark:text-red-100',
}

export default function DeadlineBanner({ info, className = '' }) {
  const b = deadlineBanner({ deadline: info?.deadline, state: info?.state, isAdmin: Boolean(info?.isAdmin), pastHardStop: Boolean(info?.pastHardStop) })
  if (!b) return null
  return (
    <div role="alert" data-testid="deadline-banner" data-tone={b.tone} data-hard-stop={b.hardStop ? 'true' : 'false'} className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3 ${TONES[b.tone]} ${className}`}>
      <span aria-hidden="true" className="mt-0.5 text-xl leading-none">{b.tone === 'danger' ? '⚠️' : '⏰'}</span>
      <div className="min-w-0">
        <p data-testid="deadline-banner-title" className="text-base font-black">{b.title}</p>
        <p className="mt-0.5 text-sm font-medium">{b.detail}</p>
      </div>
    </div>
  )
}
