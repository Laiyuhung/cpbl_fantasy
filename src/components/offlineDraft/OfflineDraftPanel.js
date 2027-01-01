'use client'
// 手動登錄選秀的狀態卡（#503／#511 P5）：聯盟概覽與聯盟設定頁用。顯示登錄狀態、期限（逾期紅字）、完成幾隊，
// 並連到登錄頁（/league/[leagueId]/draft）。草稿內容只有登錄頁的管理員看得到（決定 5.5）。
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getOfflineDraft } from '@/lib/client/api/offlineDraft'
import { manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'
import DeadlineBanner from '@/components/offlineDraft/DeadlineBanner'

const STATE_TEXT = { none: '尚未開始登錄', draft: '登錄中', submitted: '已登錄完成' }

export default function OfflineDraftPanel({ leagueId, className = '' }) {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    getOfflineDraft(leagueId).then((d) => { if (active) setInfo(d) }).catch((e) => { if (active) setError(e.message || '讀取登錄狀態失敗') })
    return () => { active = false }
  }, [leagueId])

  if (error) return <div className={`rounded-2xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-700 dark:text-red-300 ${className}`}>{error}</div>
  if (!info || info.draftType !== 'Manual Entry') return null
  // 已過硬停止（不能再送出）：不再引導「開始登錄／繼續登錄」，只看狀態（與頁面上的橫幅一致）
  const stopped = info.pastHardStop && info.state !== 'submitted'
  const action = info.state === 'submitted' ? '查看陣容' : stopped ? '查看登錄狀態' : info.isAdmin ? (info.state === 'draft' ? '繼續登錄' : '前往開始登錄') : '查看登錄進度'
  const href = info.state === 'submitted' ? `/league/${leagueId}/roster` : `/league/${leagueId}/draft`
  return (
    <section data-testid="offline-draft-panel" className={`rounded-2xl border border-cyan-500/30 bg-cyan-500/5 p-4 sm:p-6 ${className}`}>
      <DeadlineBanner info={info} className="mb-4" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900 dark:text-white">手動登錄選秀・{STATE_TEXT[info.state] || '—'}</h2>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">
            登錄期限：{info.deadline ? `${manualDeadlineFromIso(info.deadline)} 23:59` : '未設定'}
            {info.overdue && info.state !== 'submitted' && <span className="ml-1 font-bold text-red-600 dark:text-red-400">（已逾期）</span>}
            {info.state === 'draft' && `・已完成 ${info.completedTeams ?? 0} / ${info.totalTeams} 隊`}
          </p>
        </div>
        <Link href={href} className="inline-flex min-h-10 items-center rounded-xl bg-cyan-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-400">{action}</Link>
      </div>
    </section>
  )
}
