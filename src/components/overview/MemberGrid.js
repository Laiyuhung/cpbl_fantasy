'use client'

import { SectionHeading, TeamAvatar, EmptyState, SURFACE } from './shared'
import PlayerLink from '@/components/PlayerLink'
import { getRoleLabel, ROLE_BADGE_CLASSES } from '@/lib/shared/roles'

export default function MemberGrid({ members, maxTeams, myManagerId, inviteButton }) {
  return (
    <section>
      <SectionHeading
        accent="bg-emerald-500"
        aside={
          <div className="flex items-center gap-3">
            {inviteButton}
            <span className="px-3 py-1 rounded-full text-sm font-bold bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {members.length} / {maxTeams} 隊
            </span>
          </div>
        }
      >
        聯盟成員
      </SectionHeading>

      {members.length === 0 ? (
        <EmptyState title="聯盟還沒有成員" description="用邀請連結把朋友找進來。" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {members.map((member) => {
            const isMe = String(member.manager_id) === String(myManagerId)
            return (
              <div
                key={member.manager_id}
                className={`${SURFACE} p-4 flex items-center gap-3 transition-all hover:-translate-y-0.5 hover:shadow-lg hover:shadow-cyan-500/10 ${isMe ? 'ring-2 ring-cyan-500/50' : ''}`}
              >
                <TeamAvatar name={member.nickname} highlight={isMe} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="font-black text-slate-900 dark:text-white truncate">
                    <PlayerLink managerId={member.manager_id} name={member.managers?.name || member.nickname}>{member.nickname}</PlayerLink>
                    {isMe && <span className="ml-1.5 align-middle text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">我</span>}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{member.managers?.name || '—'}</div>
                  {member.role && (
                    <span className={`inline-block mt-1.5 text-[11px] font-bold px-2 py-0.5 rounded border ${ROLE_BADGE_CLASSES[member.role] || ROLE_BADGE_CLASSES.member}`}>
                      {getRoleLabel(member.role)}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
