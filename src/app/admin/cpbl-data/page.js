'use client'

// 中職數據（後台）：把「即時同步監控」和「官網比賽數據」合在同一頁，用分頁切換。
//   ?tab=live（預設）：自動抓取的總開關、頻率、額度、每場現況、執行紀錄
//   ?tab=games：整季每場有沒有寫進資料庫、查看官網數據、手動補抓
// 只掛載目前的分頁（切走後它的自動更新就停止）。
import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import LiveSyncPanel from '@/components/admin/LiveSyncPanel'
import BoxGamesPanel from '@/components/admin/BoxGamesPanel'
import PageLoader from '@/components/PageLoader'

const TABS = [
  { key: 'live', label: '即時同步監控' },
  { key: 'games', label: '全季比賽與補抓' },
]

function Inner() {
  const params = useSearchParams()
  const initial = params.get('tab') === 'games' ? 'games' : 'live'
  const [tab, setTab] = useState(initial)
  const pick = (key) => {
    setTab(key)
    window.history.replaceState(null, '', `?tab=${key}`)
  }
  return (
    <>
      <div className="mx-auto max-w-6xl px-4 pt-4 sm:pt-6">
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
      {tab === 'live' ? <LiveSyncPanel /> : <BoxGamesPanel />}
    </>
  )
}

export default function CpblDataPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Inner />
    </Suspense>
  )
}
