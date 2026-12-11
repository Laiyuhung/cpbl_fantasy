'use client'
// 聯盟邀請管理（聯盟管理員／共同管理員）：用註冊信箱或使用者 ID 邀請玩家、看已邀請未回覆的人、再提醒、取消邀請；續開的聯盟還能一鍵邀請上一季的其他成員。邀請會先占一個席位。
import { useCallback, useEffect, useState } from 'react'
import PlayerLink from '@/components/PlayerLink'

export default function InvitesPanel({ leagueId }) {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [picked, setPicked] = useState([])
  const [who, setWho] = useState('')
  const [info, setInfo] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/league/${leagueId}/invites`)
      const j = await res.json()
      if (res.ok && j.success && !j.unavailable) setData(j)
    } catch { /* 忽略：下次再試 */ }
  }, [leagueId])
  useEffect(() => { load() }, [load])

  const post = async (body, key) => {
    setBusy(key); setError(''); setInfo('')
    try {
      const res = await fetch(`/api/league/${leagueId}/invites`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json()
      if (!res.ok || !j.success) setError(j.error || '處理失敗')
      else {
        if (body.action === 'invite') setPicked([])
        if (body.action === 'invite_by') { setWho(''); setInfo(`已邀請 ${j.name || '對方'}，對方會收到通知`) }
        if (body.action === 'remind') setInfo(j.message || '已重新提醒')
      }
    } catch { setError('處理失敗，請稍後再試') }
    finally { setBusy(''); load() }
  }

  if (!data) return null
  const pending = data.pending || []
  const candidates = data.candidates || []
  const room = Math.max(0, (data.max_teams || 0) - (data.member_count || 0) - pending.length)
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  return (
    <section data-testid="invites-panel" className="rounded-2xl border border-emerald-300/60 bg-emerald-50 p-4 sm:p-5 dark:border-emerald-400/30 dark:bg-emerald-500/10">
      <h3 className="mb-1 text-sm font-bold text-emerald-900 dark:text-emerald-200">邀請玩家（待回覆 {pending.length}）</h3>
      <p className="mb-3 text-xs text-slate-600 dark:text-slate-300">隊伍 {data.member_count} 位成員 + {pending.length} 位邀請中 / 上限 {data.max_teams}。邀請會先占一個席位，名額快滿時要先取消邀請才能再加別人。</p>
      {error && <p data-testid="invites-error" className="mb-2 text-sm text-red-600">{error}</p>}
      {info && <p data-testid="invites-info" className="mb-2 text-sm text-emerald-700 dark:text-emerald-300">{info}</p>}
      <form
        onSubmit={(e) => { e.preventDefault(); if (who.trim()) post({ action: 'invite_by', identifier: who.trim() }, 'invite_by') }}
        className="mb-4 flex flex-col gap-2 sm:flex-row"
      >
        <input
          data-testid="invite-identifier" value={who} onChange={(e) => setWho(e.target.value)} maxLength={120}
          placeholder="對方的註冊信箱或使用者 ID（個人資料頁可複製）"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-white/5 dark:text-white"
        />
        <button data-testid="invite-submit" type="submit" disabled={busy === 'invite_by' || !who.trim() || room < 1} className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">{busy === 'invite_by' ? '送出中…' : '送出邀請'}</button>
      </form>
      {pending.length > 0 && (
        <ul className="space-y-2">
          {pending.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 rounded-xl bg-white/80 px-3 py-2 dark:bg-white/5">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900 dark:text-white"><PlayerLink managerId={i.manager_id} name={i.name} /></div>
                <div className="text-xs text-slate-500">邀請於 {new Date(i.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}{i.invited_by_name ? `・${i.invited_by_name}` : ''}{i.last_reminded_at ? `・上次提醒 ${new Date(i.last_reminded_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}` : ''}</div>
              </div>
              <div className="flex shrink-0 gap-2">
                <button data-testid="invite-remind" disabled={busy === `r${i.id}` || new Date(i.can_remind_at) > new Date()} title={new Date(i.can_remind_at) > new Date() ? `${new Date(i.can_remind_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} 後可再提醒` : '重新送一則通知給對方'} onClick={() => post({ action: 'remind', invite_id: i.id }, `r${i.id}`)} className="rounded-lg border border-emerald-500 px-3 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-40 dark:text-emerald-300 dark:hover:bg-white/10">再提醒</button>
                <button disabled={busy === i.id} onClick={() => post({ action: 'cancel', invite_id: i.id }, i.id)} className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:text-slate-200 dark:hover:bg-white/10">取消邀請</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {candidates.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 text-xs font-bold text-slate-600 dark:text-slate-300">邀請更多上一季成員（還可容納 {room} 人）</div>
          <div className="flex flex-wrap gap-2">
            {candidates.map((c) => (
              <button key={c.manager_id} type="button" onClick={() => toggle(c.manager_id)} className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${picked.includes(c.manager_id) ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 bg-white text-slate-700 dark:border-white/20 dark:bg-white/5 dark:text-slate-200'}`}>{c.name}</button>
            ))}
          </div>
          <button disabled={busy === 'invite' || picked.length === 0 || picked.length > room} onClick={() => post({ action: 'invite', manager_ids: picked }, 'invite')} className="mt-3 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">送出邀請{picked.length ? `（${picked.length}）` : ''}</button>
        </div>
      )}
    </section>
  )
}
