'use client'

import { getRoleLabel, ROLE_BADGE_CLASSES } from '@/lib/shared/roles'
import ScoringTypeInfo from '@/components/ScoringTypeInfo'
import { getStatusMeta, SCORING_TYPE_LABELS, formatWeekRange, getWeekTypeMeta } from './shared'

// 主視覺：淺色是米色面板、深色維持深色面板。右側顯示「我的球隊」數據；選秀前沒有戰績時只顯示聯盟資訊。
function HeroStat({ label, value, hint, tone = 'text-slate-900 dark:text-white', className = '' }) {
  return (
    <div className={`rounded-xl bg-white/60 border border-beige-300 dark:bg-white/5 dark:border-white/10 px-3 py-2 sm:px-4 sm:py-3 backdrop-blur min-w-0 sm:min-w-[110px] ${className}`}>
      <div className="text-[11px] font-bold tracking-wider text-cyan-800 dark:text-cyan-200/70">{label}</div>
      <div className={`mt-1 text-xl sm:text-2xl font-black tabular-nums leading-none whitespace-nowrap ${tone}`}>{value}</div>
      {hint && <div className="mt-1 text-[11px] text-slate-500 dark:text-white/50 truncate sm:max-w-[150px]">{hint}</div>}
    </div>
  )
}

export default function LeagueHero({
  leagueName,
  status,
  role,
  scoringType,
  weekDetails,
  totalWeeks,
  myStanding,   // { rank, record_display, streak } | null
  myMatchup,    // { myScore, opponentScore, opponentName } | null
  memberCount,
  maxTeams,
  actions,      // 右上角的按鈕（例如邀請連結）
}) {
  const statusMeta = getStatusMeta(status)
  const weekMeta = weekDetails ? getWeekTypeMeta(weekDetails.week_type) : null
  const lead = myMatchup ? myMatchup.myScore - myMatchup.opponentScore : 0

  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-beige-100 via-beige-100 to-amber-100 border border-beige-300 shadow-sm dark:from-slate-900 dark:via-slate-900 dark:to-cyan-950 dark:border-slate-800 dark:shadow-xl dark:shadow-slate-900/20">
      <div className="pointer-events-none absolute -top-24 -left-16 w-80 h-80 rounded-full bg-amber-400/25 dark:bg-cyan-500/20 blur-3xl"></div>
      <svg className="pointer-events-none absolute -right-10 -bottom-16 w-[320px] h-[320px] text-amber-700/10 dark:text-cyan-300/10" viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M100 20 L180 100 L100 180 L20 100 Z" />
        <path d="M100 55 L145 100 L100 145 L55 100 Z" />
        <circle cx="100" cy="100" r="9" />
        <path d="M20 100 A113 113 0 0 1 180 100" />
      </svg>

      <div className="relative p-4 sm:p-8 flex flex-col xl:flex-row xl:items-end xl:justify-between gap-4 sm:gap-6">
        <div className="min-w-0">
          <p className="text-xs font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">聯盟總覽</p>
          <h1 className="mt-1 sm:mt-2 text-2xl sm:text-4xl font-black text-slate-900 dark:text-white break-words">{leagueName}</h1>

          <div className="mt-3 sm:mt-4 flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className={`inline-flex items-center gap-2 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border text-xs font-bold ${statusMeta.chip}`}>
              <span className={`w-2 h-2 rounded-full ${statusMeta.dot}`}></span>
              {statusMeta.label}
            </span>
            {role && (
              <span className={`px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border text-xs font-bold ${ROLE_BADGE_CLASSES[role] || ROLE_BADGE_CLASSES.member}`}>
                我的身分：{getRoleLabel(role)}
              </span>
            )}
            {scoringType && (
              <span className="px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border border-beige-300 bg-beige-200 text-xs font-bold text-slate-800 dark:border-white/15 dark:bg-white/5 dark:text-slate-200">
                {SCORING_TYPE_LABELS[scoringType] || scoringType}
                <ScoringTypeInfo type={scoringType} className="ml-1.5 align-[-2px]" />
              </span>
            )}
            {maxTeams > 0 && (
              <span className="px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border border-beige-300 bg-beige-200 text-xs font-bold text-slate-800 dark:border-white/15 dark:bg-white/5 dark:text-slate-200">
                {memberCount} / {maxTeams} 隊
              </span>
            )}
          </div>

          {weekDetails && (
            <p className="mt-3 sm:mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
              <span className="font-bold text-slate-900 dark:text-white">第 {weekDetails.week_number} 週{totalWeeks ? ` / ${totalWeeks}` : ''}</span>
              <span>{formatWeekRange(weekDetails)}</span>
              {weekMeta && <span className="px-2 py-0.5 rounded bg-beige-200 dark:bg-white/10 text-xs font-bold text-slate-800 dark:text-slate-200">{weekMeta.label}</span>}
            </p>
          )}
          {actions && <div className="mt-5 flex flex-wrap gap-2.5">{actions}</div>}
        </div>

        {(myStanding || myMatchup) && (
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-3 sm:shrink-0 min-w-0">
            {myStanding && <HeroStat label="目前排名" value={myStanding.rank ? `第 ${myStanding.rank}` : '—'} hint={myStanding.nickname} />}
            {myStanding && <HeroStat label="戰績" value={myStanding.record_display || '0-0-0'} hint="W-L-T" />}
            {myMatchup && (
              <HeroStat
                label={myMatchup.label || '本週對戰'}
                value={`${myMatchup.myScore} : ${myMatchup.opponentScore}`}
                hint={`vs ${myMatchup.opponentName || '輪空'}`}
                className="col-span-2"
                tone={lead > 0 ? 'text-emerald-600 dark:text-emerald-300' : lead < 0 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-900 dark:text-white'}
              />
            )}
          </div>
        )}
      </div>
    </section>
  )
}
