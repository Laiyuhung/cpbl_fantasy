'use client'
// 聯盟頁上的「查看歷史」入口：這個聯盟有歷史頁（已結束並封存）才會出現，點了直接進到這個聯盟的歷史。
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getHistoryAvailability } from '@/lib/client/api/standings'

export default function HistoryLinkBanner({ leagueId }) {
  const [info, setInfo] = useState(null)
  useEffect(() => {
    if (!leagueId) return
    let cancelled = false
    getHistoryAvailability(leagueId).then((j) => { if (!cancelled && j?.available) setInfo(j) }).catch(() => { })
    return () => { cancelled = true }
  }, [leagueId])
  if (!info) return null
  return (
    <div data-testid="history-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-300/50 bg-cyan-50 px-4 py-3.5 dark:border-cyan-400/30 dark:bg-cyan-500/10">
      <div className="min-w-0">
        <div className="text-sm font-black text-slate-900 dark:text-white">這個聯盟已經結束{info.season ? `（${info.season} 賽季）` : ''}</div>
        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">完整的戰績、每週對戰與各類別比分、季後賽、異動紀錄和選秀結果，都收在歷史賽季。</p>
      </div>
      <Link href={`/history/${leagueId}`} data-testid="history-banner-link" className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-sm font-bold text-slate-950 shadow-lg shadow-cyan-500/20 transition-colors hover:bg-cyan-400">
        查看我的歷史 <span aria-hidden>→</span>
      </Link>
    </div>
  )
}
