'use client'
// 全站積分排行（#484 PR 7）：「我的名次與前 N%」加上完成 10 場以上玩家的榜單（Leaderboard 元件）；
// 上方是「我的積分紀錄」（#484 PR 8：積分曲線與最近變動，MyRatingPanel 元件）。
import { FormHero, Chip } from '@/components/leagueForm/ui'
import Leaderboard from '@/components/rating/Leaderboard'
import { PROVISIONAL_GAMES } from '@/lib/shared/ratingTiers'

export default function RatingPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:py-8">
      <FormHero eyebrow="RATING" title="積分排行" subtitle="全站玩家的積分與等級。每位玩家一個積分，跨聯盟累計；每天結算一次。">
        <Chip tone="cyan">完成 {PROVISIONAL_GAMES} 場對戰後上榜</Chip>
      </FormHero>
      <Leaderboard />
    </div>
  )
}
