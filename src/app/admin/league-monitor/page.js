'use client'

// 聯盟監控（後台）：聯盟列表與監控 ＋ 最終排名登錄，用分頁切換。
//   ?tab=monitor（預設）／?tab=standings
import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import LeagueMonitorPanel from '@/components/admin/LeagueMonitorPanel'
import FinalStandingsPanel from '@/components/admin/FinalStandingsPanel'
import PageLoader from '@/components/PageLoader'

const TABS = [
  { key: 'monitor', label: '聯盟監控' },
  { key: 'standings', label: '最終排名' },
]

function Inner() {
  const params = useSearchParams()
  const [tab, setTab] = useState(params.get('tab') === 'standings' ? 'standings' : 'monitor')
  const pick = (key) => {
    setTab(key)
    window.history.replaceState(null, '', `?tab=${key}`)
  }
  return (
    <>
      <div className="mx-auto max-w-[1600px] px-4 pt-4 sm:px-6 sm:pt-6 lg:px-8">
        <div role="tablist" className="inline-flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-slate-800/60">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              data-testid={`tab-${t.key}`}
              onClick={() => pick(t.key)}
              className={`rounded-lg px-4 py-1.5 text-sm font-bold transition-colors ${tab === t.key ? 'bg-cyan-500 text-slate-950 shadow' : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-white/10'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'monitor' ? <LeagueMonitorPanel /> : <FinalStandingsPanel />}
    </>
  )
}

export default function LeagueMonitorPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Inner />
    </Suspense>
  )
}
