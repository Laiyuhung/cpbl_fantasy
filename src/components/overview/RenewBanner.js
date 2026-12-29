'use client'
// 已結束聯盟上的「續開下一季」入口：只有聯盟管理員／共同管理員（與網站管理員）看得到；SQL 還沒執行或不能續開時整塊不顯示。
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getRenewInfo } from '@/lib/client/api/membership'

export default function RenewBanner({ leagueId }) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    if (!leagueId) return
    let cancelled = false
    getRenewInfo(leagueId).then((j) => { if (!cancelled) setInfo(j) }).catch(() => { })
    return () => { cancelled = true }
  }, [leagueId])
  if (!info) return null

  if (info.can_renew) {
    return (
      <div data-testid="renew-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300/60 bg-emerald-50 px-4 py-3.5 dark:border-emerald-400/30 dark:bg-emerald-500/10">
        <div className="min-w-0">
          <div className="text-sm font-black text-slate-900 dark:text-white">續開聯盟，繼續下一個賽季</div>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">沿用這個聯盟的設定與計分項目，並可一次邀請原玩家；對方會收到通知。</p>
        </div>
        <Link href={`/create_league?renew=${leagueId}`} data-testid="renew-banner-link" className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-emerald-500/20 transition-colors hover:bg-emerald-600">
          續開聯盟 <span aria-hidden>→</span>
        </Link>
      </div>
    )
  }
  if (info.reason === 'renewed' && info.renewed_to?.league_id) {
    return (
      <div data-testid="renew-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300/60 bg-emerald-50 px-4 py-3.5 dark:border-emerald-400/30 dark:bg-emerald-500/10">
        <div className="text-sm font-black text-slate-900 dark:text-white">這個聯盟已經續開了新賽季</div>
        <Link href={`/league/${info.renewed_to.league_id}`} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-600">前往新賽季 <span aria-hidden>→</span></Link>
      </div>
    )
  }
  if (info.reason === 'unavailable') {
    return (
      <div data-testid="renew-banner" className="rounded-2xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
        <span className="font-bold">續開聯盟尚未啟用：</span>資料庫還沒更新，需先執行 supabase/migrations/20270107_league_renew.sql。
      </div>
    )
  }
  if (info.reason === 'closed') {
    return (
      <div data-testid="renew-banner" className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
        <span className="font-bold">續開聯盟尚未開放：</span>開放後這裡會出現「續開聯盟」按鈕，請等網站公告。
      </div>
    )
  }
  // 最晚開始計分日的前 5 天起停止續開（reason: 'season-closed'，#507）：入口直接收掉，不顯示橫幅。網站管理員不受限，會走上面的 can_renew。
  return null
}
