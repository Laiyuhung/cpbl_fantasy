'use client'
// 專屬邀請頁：只有被邀請的那個人打得開（別人、沒登入的人都看不到內容）。接受／婉拒都在這裡；已經在聯盟裡就直接顯示「前往聯盟」。
import { useCallback, useEffect, useState } from 'react'
import useConfirm from '@/lib/client/useConfirm'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'
import { FormHero, Chip, Notice, StateScreen, PRIMARY_BTN, GHOST_BTN } from '@/components/leagueForm/ui'
import { optionLabel } from '@/components/leagueForm/labels'
import LeagueRulesSections from '@/components/league/LeagueRulesSections'
import { getMyInvite, respondToInvite } from '@/lib/client/api/membership'
import { responseOf } from '@/lib/client/apiFetch'

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—')

export default function InvitePage() {
  const { askConfirm, dialog } = useConfirm()
  const { inviteId } = useParams()
  const router = useRouter()
  const [state, setState] = useState({ loading: true, data: null, error: '' })
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [rules, setRules] = useState(null) // { settings, weights }

  const load = useCallback(async () => {
    try {
      const j = await getMyInvite(inviteId)
      setState({ loading: false, data: j, error: '' })
    } catch (e) {
      if (e?.status === 401) { router.replace(`/login?redirect=${encodeURIComponent(`/invite/${inviteId}`)}`); return }
      // 伺服器回的錯誤照原樣顯示；連不上（沒有回應內容）維持原本的提示
      setState({ loading: false, data: null, error: e?.data ? e.message : '讀取失敗，請稍後再試' })
    }
  }, [inviteId, router])
  useEffect(() => { load() }, [load])

  // 完整聯盟規則直接顯示在這頁（和外部加入頁同一份，不用跳過去）
  const leagueId = state.data?.league?.league_id
  const pendingNow = state.data?.invite?.status === 'pending' && !state.data?.already_member
  useEffect(() => {
    if (!leagueId || !pendingNow) return undefined
    let alive = true
    ;(async () => {
      try {
        const [lr, wr] = await Promise.all([
          fetch(`/api/league/${leagueId}`).then((r) => r.json()),
          fetch(`/api/league-settings/weights?league_id=${leagueId}`).then((r) => r.json()).catch(() => null),
        ])
        if (!alive || !lr?.success || !lr.league) return
        const weights = { batter: {}, pitcher: {} }
        for (const w of wr?.data || []) if (weights[w.category_type]) weights[w.category_type][w.category_name] = w.weight
        setRules({ settings: lr.league, weights, members: lr.members?.length || 0, max: lr.maxTeams || lr.league.max_teams || 0 })
      } catch { /* 沒載到規則就只顯示摘要 */ }
    })()
    return () => { alive = false }
  }, [leagueId, pendingNow])

  const act = async (action) => {
    if (action === 'decline' && !(await askConfirm({ title: '婉拒邀請', message: '確定要婉拒這個邀請嗎？管理員會收到通知。', confirmText: '婉拒', tone: 'danger' }))) return
    setBusy(action); setMessage('')
    try {
      const j = await responseOf(respondToInvite(inviteId, action))
      if (!j.success) { setMessage(j.error || '處理失敗'); await load(); return }
      if (action === 'accept') {
        window.dispatchEvent(new Event('leagues-changed'))
        router.push(`/league/${j.league_id}`)
      } else {
        await load()
      }
    } catch {
      setMessage('處理失敗，請稍後再試')
    } finally {
      setBusy('')
    }
  }

  if (state.loading) return <PageLoader fullScreen text="載入邀請中…" />
  if (state.error) {
    return <StateScreen tone="red" title="這個邀請無法開啟" text={state.error} actionLabel="回首頁" onAction={() => router.push('/home')} />
  }

  const { invite, league, inviter_name: inviter, already_member: member, blocked_reason: blocked } = state.data
  const name = league?.league_name || '聯盟'
  const leagueHref = league ? `/league/${league.league_id}` : '/home'

  // 已經在聯盟裡（不論邀請本身是什麼狀態）
  if (member) {
    return (
      <div data-testid="invite-already" className="mx-auto max-w-md p-8 text-center">
        <h2 className="mb-2 text-xl font-bold text-slate-900 dark:text-white">你已經在「{name}」裡了</h2>
        <p className="mb-6 text-sm text-slate-600 dark:text-slate-300">不需要再處理這個邀請。</p>
        <Link href={leagueHref} className={PRIMARY_BTN}>前往聯盟</Link>
      </div>
    )
  }
  if (invite.status !== 'pending') {
    const text = { accepted: '你已經接受過這個邀請', declined: '你已經婉拒這個邀請', cancelled: '管理員已經取消這個邀請' }[invite.status] || '這個邀請已經處理過了'
    return (
      <div data-testid="invite-closed" className="mx-auto max-w-md p-8 text-center">
        <h2 className="mb-2 text-xl font-bold text-slate-900 dark:text-white">{text}</h2>
        <p className="mb-6 text-sm text-slate-600 dark:text-slate-300">「{name}」的這筆邀請已不能再使用{invite.status === 'declined' ? '；如果改變主意，請聯絡聯盟管理員重新邀請你。' : '。'}</p>
        <Link href="/home" className={PRIMARY_BTN}>回首頁</Link>
      </div>
    )
  }

  return (
    <div data-testid="invite-page" className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
      {dialog}
      <FormHero eyebrow="聯盟邀請" title={name} subtitle={`${inviter || '管理員'} 邀請你加入這個聯盟。你的名額已經保留。`}>
        <Chip tone="cyan">隊伍 {league?.member_count ?? '—'} / {league?.max_teams ?? '—'}</Chip>
        {league?.scoring_type && <Chip>{optionLabel('Scoring Type', league.scoring_type)}</Chip>}
        {league?.live_draft_time && <Chip tone="amber">選秀 {fmt(league.live_draft_time)}</Chip>}
      </FormHero>

      <div className="mt-6 space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700 dark:border-white/10 dark:bg-slate-900/70 dark:text-slate-200">
          <div>邀請時間：{fmt(invite.created_at)}</div>
        </div>

        {rules && <LeagueRulesSections s={rules.settings} currentMembers={rules.members} maxTeams={rules.max} categoryWeights={rules.weights} />}

        {blocked && <Notice tone="warn">這個邀請目前不能接受：{blocked}</Notice>}
        {message && <Notice tone="error">{message}</Notice>}

        <div className="flex flex-wrap gap-3">
          <button data-testid="invite-accept" disabled={Boolean(busy) || Boolean(blocked)} onClick={() => act('accept')} className={PRIMARY_BTN}>{busy === 'accept' ? '加入中…' : '接受邀請並加入'}</button>
          <button data-testid="invite-decline" disabled={Boolean(busy)} onClick={() => act('decline')} className={GHOST_BTN}>{busy === 'decline' ? '處理中…' : '婉拒'}</button>
        </div>
      </div>
    </div>
  )
}
