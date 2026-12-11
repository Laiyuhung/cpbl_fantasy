'use client'
// 玩家名字：點一下看他參與的聯盟與總成績（聯盟首頁的戰績表、成員、加入審核、邀請等地方共用）
import { useState } from 'react'
import { useParams } from 'next/navigation'
import PlayerLeaguesModal from '@/components/PlayerLeaguesModal'

export default function PlayerLink({ managerId, name, className = '', children }) {
  const [open, setOpen] = useState(false)
  const leagueId = useParams()?.leagueId || ''
  if (!managerId) return <span className={className}>{children ?? name}</span>
  return (
    <>
      <button
        type="button"
        data-testid="player-link"
        onClick={(e) => { e.stopPropagation(); setOpen(true) }}
        title={`${name || '玩家'}：點擊看參與的聯盟與成績`}
        className={`min-w-0 max-w-full truncate text-left underline-offset-2 hover:underline focus-visible:underline ${className}`}
      >
        {children ?? name}
      </button>
      {open && <PlayerLeaguesModal leagueId={leagueId} manager={{ id: managerId, name: name || '玩家' }} onClose={() => setOpen(false)} />}
    </>
  )
}
