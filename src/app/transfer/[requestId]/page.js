'use client'
// 接手隊伍請求頁（#175）：聯盟管理員想把某支隊伍交給你，只有你（被請求的人）打得開。
// 按「接受」才會真的移轉；按「婉拒」就結束。別人、沒登入的人都看不到內容。
import { useCallback, useEffect, useState } from 'react'
import useConfirm from '@/lib/client/useConfirm'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'
import { FormHero, Chip, Notice, StateScreen, PRIMARY_BTN, GHOST_BTN } from '@/components/leagueForm/ui'
import { getTransferRequest, respondTransferRequest } from '@/lib/client/api/membership'

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—')

const CLOSED_TEXT = {
  accepted: ['你已經接手這支隊伍', '隊伍已經在你名下，可以直接前往聯盟。'],
  declined: ['你已經婉拒這個請求', '如果改變主意，請聯絡聯盟管理員重新送出。'],
  cancelled: ['聯盟管理員已經取消這個請求', '這個請求已不能再使用。'],
  expired: ['這個請求已經過期', '請聯絡聯盟管理員重新送出。'],
  failed: ['這個請求已經無法完成', '請聯絡聯盟管理員。'],
}

export default function TransferRequestPage() {
  const { askConfirm, dialog } = useConfirm()
  const { requestId } = useParams()
  const router = useRouter()
  const [state, setState] = useState({ loading: true, data: null, error: '' })
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    try {
      const data = await getTransferRequest(requestId)
      setState({ loading: false, data, error: '' })
    } catch (e) {
      if (e?.status === 401) { router.replace(`/login?redirect=${encodeURIComponent(`/transfer/${requestId}`)}`); return }
      setState({ loading: false, data: null, error: e?.message || '無法讀取這個請求' })
    }
  }, [requestId, router])
  useEffect(() => { load() }, [load])

  const act = async (action) => {
    if (action === 'accept' && !(await askConfirm({ title: '接手隊伍', message: '確定要接手這支隊伍嗎？接手後名單、戰績與交易紀錄都會交給你管理。', confirmText: '接手' }))) return
    if (action === 'decline' && !(await askConfirm({ title: '婉拒接手', message: '確定要婉拒嗎？聯盟管理員會收到通知。', confirmText: '婉拒', tone: 'danger' }))) return
    setBusy(action); setMessage('')
    try {
      const j = await respondTransferRequest(requestId, action)
      if (action === 'accept') {
        window.dispatchEvent(new Event('leagues-changed'))
        router.push(`/league/${j.league_id}`)
      } else {
        await load()
      }
    } catch (e) {
      setMessage(e?.message || '處理失敗，請稍後再試')
      await load()
    } finally {
      setBusy('')
    }
  }

  if (state.loading) return <PageLoader fullScreen text="載入請求中…" />
  if (state.error) {
    return <StateScreen tone="red" title="這個請求無法開啟" text={state.error} actionLabel="回首頁" onAction={() => router.push('/home')} />
  }

  const { request, league, team_name: team, old_manager_name: oldName, requester_name: requester, accept_blocked_reason: acceptBlocked } = state.data
  const name = league?.league_name || '聯盟'

  if (request.status !== 'pending') {
    const [title, text] = CLOSED_TEXT[request.status] || ['這個請求已經處理過了', '']
    return (
      <div data-testid="transfer-closed" className="mx-auto max-w-md p-8 text-center">
        <h2 className="mb-2 text-xl font-bold text-slate-900 dark:text-white">{title}</h2>
        <p className="mb-2 text-sm text-slate-600 dark:text-slate-300">「{name}」的「{team}」：{text}</p>
        {request.failure_reason && <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">原因：{request.failure_reason}</p>}
        {message && <Notice tone="error" className="mb-4">{message}</Notice>}
        <div className="mt-6">
          {request.status === 'accepted'
            ? <Link href={`/league/${league.league_id}`} className={PRIMARY_BTN}>前往聯盟</Link>
            : <Link href="/home" className={PRIMARY_BTN}>回首頁</Link>}
        </div>
      </div>
    )
  }

  return (
    <div data-testid="transfer-page" className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
      {dialog}
      <FormHero eyebrow="接手隊伍" title={name} subtitle={`${requester || '聯盟管理員'} 想把「${team}」交給你管理。`}>
        <Chip tone="cyan">隊伍：{team}</Chip>
        <Chip tone="amber">{fmt(request.expires_at)} 前有效</Chip>
      </FormHero>

      <div className="mt-6 space-y-4">
        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-700 dark:border-white/10 dark:bg-slate-900/70 dark:text-slate-200">
          <p>接受後，這支隊伍目前的名單、戰績、交易紀錄與 waiver 申請都會改由你管理，原本的經理人（{oldName}）會離開聯盟。</p>
          <p>你會以一般成員的身分加入；隊名會先改成你的名稱，之後可以自己修改。</p>
          <p className="text-slate-500 dark:text-slate-400">送出時間：{fmt(request.created_at)}</p>
        </div>

        {message && <Notice tone="error">{message}</Notice>}
        {acceptBlocked && <div data-testid="transfer-blocked"><Notice tone="warn">{acceptBlocked}</Notice></div>}

        <div className="flex flex-wrap gap-3">
          <button data-testid="transfer-accept" disabled={Boolean(busy) || Boolean(acceptBlocked)} onClick={() => act('accept')} className={PRIMARY_BTN}>{busy === 'accept' ? '移轉中…' : '接受並接手隊伍'}</button>
          <button data-testid="transfer-decline" disabled={Boolean(busy)} onClick={() => act('decline')} className={GHOST_BTN}>{busy === 'decline' ? '處理中…' : '婉拒'}</button>
        </div>
      </div>
    </div>
  )
}
