'use client'
// 歷史聯盟頁的「切換賽季」：選單只有年分（沒有聯盟名稱，也不能在這裡切換到別的聯盟）。
//   選別的賽季 → 那一季只有一個我參加過的聯盟就直接過去，有多個（或沒有）就回到該賽季的聯盟列表（/history?season=）。
import Dropdown from '@/components/Dropdown'
import { useEffect, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import { getHistoryOverview } from '@/lib/client/api/standings'

const SELECT = 'rounded-lg border border-beige-400 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-cyan-500/50 dark:border-white/15 dark:bg-slate-800 dark:text-slate-100'

export default function SeasonSwitcher({ season, isTest, tab }) {
  const router = useRouter()
  const [seasons, setSeasons] = useState(null)

  useEffect(() => {
    let cancelled = false
    getHistoryOverview({ includeTest: isTest }).then((j) => { if (!cancelled) setSeasons(j.seasons) }).catch(() => { })
    return () => { cancelled = true }
  }, [isTest])

  if (!seasons || !seasons.length) return null
  const hash = tab && tab !== 'standings' ? `#${tab}` : ''

  const onSeason = (value) => {
    if (String(value) === String(season)) return
    const list = (seasons.find((s) => String(s.season) === String(value))?.leagues || [])
    const mineList = list.filter((l) => l.me)
    const target = mineList.length === 1 ? mineList[0] : list.length === 1 ? list[0] : null
    router.push(target ? `/history/${target.league_id}${hash}` : `/history?season=${value}`)
  }

  return (
    <div data-testid="season-switcher" className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-400">
        賽季
        <Dropdown data-testid="switch-season" value={String(season)} onChange={(e) => onSeason(e.target.value)} className={SELECT}>
          {seasons.map((s) => <option key={s.season} value={s.season}>{s.season}</option>)}
        </Dropdown>
      </label>
    </div>
  )
}
