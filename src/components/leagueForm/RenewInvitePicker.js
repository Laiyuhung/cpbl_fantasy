'use client'
// 續開聯盟：選擇要邀請誰（舊聯盟的其他成員，預設全選）。
import { getRoleLabel } from '@/lib/shared/roles'

export default function RenewInvitePicker({ members, selected, onChange, maxTeams }) {
  const ids = members.map((m) => m.manager_id)
  const picked = new Set(selected)
  const toggle = (id) => {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id); else next.add(id)
    onChange([...next])
  }
  const total = picked.size + 1 // 加上自己
  const over = Number.isFinite(maxTeams) && maxTeams > 0 && total > maxTeams

  return (
    <section id="section-invite" className="scroll-mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70" data-testid="renew-invite-picker">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-4 dark:border-white/10 sm:px-6">
        <div className="min-w-0">
          <h2 className="text-base font-black text-slate-900 dark:text-white sm:text-lg">邀請成員</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 sm:text-sm">聯盟建立後，會通知被勾選的人。沒勾的人之後也可以在聯盟頁再邀請；其他人可以用邀請連結加入。</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={() => onChange(ids)} className="rounded-lg px-3 py-1.5 text-xs font-bold text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300">全選</button>
          <button type="button" onClick={() => onChange([])} className="rounded-lg px-3 py-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/10">全不選</button>
        </div>
      </header>
      {members.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500 dark:text-slate-400 sm:px-6">舊聯盟沒有其他成員可以邀請，建立後可以用邀請連結邀請玩家。</p>
      ) : (
        <ul className="grid gap-2 p-4 sm:grid-cols-2 sm:p-6">
          {members.map((m) => {
            const on = picked.has(m.manager_id)
            return (
              <li key={m.manager_id}>
                <label className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${on ? 'border-cyan-500/60 bg-cyan-500/10' : 'border-slate-200 hover:bg-slate-50 dark:border-white/10 dark:hover:bg-white/5'}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(m.manager_id)} className="h-4 w-4 shrink-0 rounded accent-cyan-500" />
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900 dark:text-white">{m.nickname || '—'}</span>
                  {m.role && m.role !== 'member' && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">{getRoleLabel(m.role)}</span>}
                </label>
              </li>
            )
          })}
        </ul>
      )}
      <div className={`border-t px-4 py-3 text-xs font-semibold sm:px-6 ${over ? 'border-red-300/60 bg-red-50 text-red-700 dark:border-red-400/20 dark:bg-red-500/10 dark:text-red-300' : 'border-slate-200 text-slate-500 dark:border-white/10 dark:text-slate-400'}`}>
        已選 {picked.size} 位，加上你共 {total} 隊{Number.isFinite(maxTeams) && maxTeams > 0 ? `（隊伍數上限 ${maxTeams}）` : ''}{over ? '：超過上限，請減少邀請人數或調高隊伍數' : ''}
      </div>
    </section>
  )
}
