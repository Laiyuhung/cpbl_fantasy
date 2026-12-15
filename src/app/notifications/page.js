'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import PageLoader from '@/components/PageLoader'
import ConfirmDialog from '@/components/ConfirmDialog'
import { notify } from '@/lib/client/notice'
import { detectEnv, enablePush, disablePush, currentSubscription, endpointHash } from '@/lib/client/pushClient'

const KINDS = [
  { id: '', label: '全部' },
  { id: 'trade', label: '交易' },
  { id: 'waiver', label: 'Waiver' },
  { id: 'move', label: '球員異動' },
  { id: 'league', label: '聯盟' },
  { id: 'draft', label: '選秀' },
  { id: 'highlight', label: '球員表現' },
]
const TIME_FMT = { hour12: false, timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }
const KIND_ICON = { trade: '🔁', waiver: '📝', move: '👥', league: '🏟️', draft: '🎯', highlight: '⚾', system: '🔔' }
const PREF_ROWS = [
  { key: 'trade', label: '交易', desc: '有人向你提案、對方接受／拒絕／撤回、審核結果、交易成立' },
  { key: 'waiver', label: '我的 Waiver 結果', desc: '你的 Waiver 申請成功或失敗（含原因）' },
  { key: 'move', label: '聯盟內其他人的異動', desc: '別人 Add、Drop 球員、Waiver 取得球員、其他人之間的交易成立' },
  { key: 'league', label: '聯盟管理', desc: '加入申請與審核結果、續開聯盟的邀請' },
  { key: 'draft', label: '選秀', desc: '輪到你選秀、再 3 手就輪到你（時間到會自動幫你選）' },
  { key: 'highlight', label: '球員表現', desc: '你持有的球員比賽中三振達 7 次（投手）或打出全壘打（打者），每場每人只通知一次' },
]

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return '剛剛'
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const Toggle = ({ on, onChange, label, disabled }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-cyan-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[1.375rem]' : 'left-0.5'}`} />
  </button>
)
const notifyChanged = () => window.dispatchEvent(new Event('notifications-changed'))

export default function NotificationsPage() {
  const router = useRouter()
  const [tab, setTab] = useState('list')
  const [kind, setKind] = useState('')
  const [items, setItems] = useState([])
  const [unread, setUnread] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [firstLoaded, setFirstLoaded] = useState(false) // 第一次載入完成後，切換分類只在列表區顯示讀取中，不再整頁換成讀取畫面
  const [error, setError] = useState('')
  const [prefs, setPrefs] = useState(null)
  const [removeTarget, setRemoveTarget] = useState(null) // 要移除的裝置（確認對話框用）
  const [env, setEnv] = useState(null)
  const [subscribed, setSubscribed] = useState(false)
  const [myHash, setMyHash] = useState(null) // 這台瀏覽器的訂閱雜湊，用來在裝置清單裡標出「這台」
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (reset = true, before = null) => {
    setError('')
    try {
      const qs = new URLSearchParams({ limit: '30' })
      if (kind) qs.set('kind', kind)
      if (before) qs.set('before', before)
      const res = await fetch(`/api/notifications?${qs}`, { cache: 'no-store' })
      if (res.status === 401) { router.push('/login'); return }
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || '讀取失敗')
      setItems((cur) => (reset ? data.notifications : [...cur, ...data.notifications]))
      setUnread(data.unread_count)
      setHasMore(data.has_more)
    } catch (e) { setError(String(e.message || e)) } finally { setLoading(false); setFirstLoaded(true) }
  }, [kind, router])
  useEffect(() => { setLoading(true); load(true) }, [load])

  const loadPrefs = useCallback(async () => {
    const res = await fetch('/api/notifications/prefs', { cache: 'no-store' })
    const data = await res.json()
    if (data.success) setPrefs(data)
    setEnv(detectEnv())
    const sub = await currentSubscription()
    setSubscribed(!!sub)
    setMyHash(sub ? await endpointHash(sub.endpoint) : null)
  }, [])
  useEffect(() => { if (tab === 'settings' && !prefs) loadPrefs() }, [tab, prefs, loadPrefs])

  const markRead = async (ids) => {
    await fetch('/api/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ids ? { action: 'read', ids } : { action: 'read', all: true }) })
    notifyChanged()
  }
  const open = async (n) => {
    if (!n.read_at) { setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x))); setUnread((u) => Math.max(0, u - 1)); markRead([n.id]) }
    if (n.link) router.push(n.link)
  }
  const readAll = async () => { await markRead(null); setItems((cur) => cur.map((x) => ({ ...x, read_at: x.read_at || new Date().toISOString() }))); setUnread(0) }
  const clearRead = async () => {
    await fetch('/api/notifications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', all: true }) })
    load(true)
  }

  const savePref = async (patch) => {
    setPrefs((p) => ({ ...p, prefs: { ...p.prefs, ...patch } }))
    const res = await fetch('/api/notifications/prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.success) { notify({ type: 'error', title: '儲存失敗', message: data.error || '請稍後再試' }); loadPrefs() }
  }
  const toggleMute = (lid) => {
    const cur = prefs.prefs.muted_league_ids || []
    savePref({ muted_league_ids: cur.includes(lid) ? cur.filter((x) => x !== lid) : [...cur, lid] })
  }
  const turnOn = async () => {
    setBusy(true)
    const r = await enablePush(prefs?.vapid_public_key)
    setBusy(false)
    if (!r.ok) notify({ type: 'error', title: '無法開啟推播', message: r.error })
    else { notify({ type: 'success', title: '已開啟這台裝置的推播' }); await loadPrefs() }
  }
  const turnOff = async () => { setBusy(true); await disablePush(); setBusy(false); notify({ type: 'info', title: '已關閉這台裝置的推播' }); await loadPrefs() }
  const removeDevice = async () => {
    const d = removeTarget
    if (!d) return
    setBusy(true)
    if (d.hash === myHash) await disablePush() // 這台：連瀏覽器本機的訂閱一起清掉
    else await fetch('/api/notifications/push', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: d.id }) })
    setBusy(false); setRemoveTarget(null)
    notify({ type: 'success', title: '已移除裝置', message: d.label })
    await loadPrefs()
  }
  const sendTest = async () => {
    setBusy(true)
    const res = await fetch('/api/notifications/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ test: true }) })
    const data = await res.json().catch(() => ({}))
    setBusy(false)
    if (res.ok && data.success && data.sent) notify({ type: 'success', title: '已送出測試通知', message: `送到 ${data.sent} 台裝置，幾秒內會跳出來` })
    else if (res.ok && data.success) notify({ type: 'error', title: '裝置沒有收到', message: '可能訂閱已失效，請先關閉再重新開啟' })
    else notify({ type: 'error', title: data.limited ? '今天的測試次數用完了' : '送出失敗', message: data.error || '請稍後再試' })
  }

  if (!firstLoaded && !error && tab === 'list') return <PageLoader />

  const card = 'rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70'
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
      <div className="mb-4 flex items-end justify-between gap-3">
        <h1 className="text-2xl font-black text-slate-900 dark:text-white">通知{unread > 0 && <span className="ml-2 rounded-full bg-rose-500 px-2 py-0.5 align-middle text-xs font-bold text-white">{unread} 則未讀</span>}</h1>
        <Link href="/notifications/guide" className="text-sm font-semibold text-cyan-700 hover:underline dark:text-cyan-300">📱 加到主畫面收通知（教學）</Link>
      </div>
      <div className="mb-4 flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-white/10 dark:bg-slate-800/60">
        {[['list', '通知'], ['settings', '設定']].map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)} data-testid={`tab-${id}`} className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-bold transition-colors ${tab === id ? 'bg-white text-slate-900 shadow dark:bg-slate-700 dark:text-white' : 'text-slate-500 dark:text-slate-400'}`}>{label}</button>
        ))}
      </div>

      {tab === 'list' && (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {KINDS.map((k) => (
              <button key={k.id} type="button" onClick={() => { if (k.id === kind) return; setKind(k.id); setItems([]); setHasMore(false) }} className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${kind === k.id ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'border-slate-300 text-slate-500 hover:bg-slate-100 dark:border-white/15 dark:text-slate-400 dark:hover:bg-white/5'}`}>{k.label}</button>
            ))}
            <span className="flex-1" />
            <button type="button" onClick={readAll} disabled={!unread} className="text-xs font-semibold text-cyan-700 hover:underline disabled:opacity-40 dark:text-cyan-300">全部標為已讀</button>
            <button type="button" onClick={clearRead} className="text-xs font-semibold text-slate-500 hover:underline dark:text-slate-400">清除已讀</button>
          </div>
          {error && <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
          <ul data-testid="notification-list" className={`${card} divide-y divide-slate-100 overflow-hidden dark:divide-white/10`}>
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => open(n)} className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 dark:hover:bg-white/5 ${n.read_at ? '' : 'bg-cyan-50/60 dark:bg-cyan-500/5'}`}>
                  <span className="mt-0.5 text-lg leading-none">{KIND_ICON[n.kind] || '🔔'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className={`truncate text-sm ${n.read_at ? 'font-semibold text-slate-700 dark:text-slate-200' : 'font-black text-slate-900 dark:text-white'}`}>{n.title}</span>
                      {!n.read_at && <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />}
                    </span>
                    {n.body && <span className="mt-0.5 block text-sm text-slate-600 dark:text-slate-300">{n.body}</span>}
                    <span className="mt-1 block text-[11px] text-slate-400">{ago(n.created_at)}</span>
                  </span>
                </button>
              </li>
            ))}
            {!items.length && loading && (
              <li data-testid="notification-list-loading" className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-400">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-cyan-500/30 border-t-cyan-500" />讀取中…
              </li>
            )}
            {!items.length && !loading && <li className="px-4 py-10 text-center text-sm text-slate-400">目前沒有通知</li>}
          </ul>
          {hasMore && <button type="button" onClick={() => load(false, items[items.length - 1]?.created_at)} className="mt-3 w-full rounded-xl border border-slate-300 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:text-slate-300 dark:hover:bg-white/5">載入更多</button>}
        </>
      )}

      {tab === 'settings' && (!prefs ? <PageLoader /> : (
        <div className="space-y-4">
          <section className={card}>
            <h2 className="border-b border-slate-200 px-5 py-3 text-base font-black text-slate-900 dark:border-white/10 dark:text-white">要收哪些通知</h2>
            <ul className="divide-y divide-slate-100 dark:divide-white/10">
              {PREF_ROWS.map((r) => (
                <li key={r.key} className="flex items-center justify-between gap-4 px-5 py-3">
                  <span><span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{r.label}</span><span className="block text-xs text-slate-500 dark:text-slate-400">{r.desc}</span></span>
                  <Toggle on={!!prefs.prefs[r.key]} onChange={(v) => savePref({ [r.key]: v })} label={r.label} />
                </li>
              ))}
            </ul>
          </section>
          {prefs.leagues.length > 1 && (
            <section className={card}>
              <h2 className="border-b border-slate-200 px-5 py-3 text-base font-black text-slate-900 dark:border-white/10 dark:text-white">靜音某個聯盟</h2>
              <ul className="divide-y divide-slate-100 dark:divide-white/10">
                {prefs.leagues.map((l) => (
                  <li key={l.league_id} className="flex items-center justify-between gap-4 px-5 py-3">
                    <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">{l.league_name}</span>
                    <Toggle on={(prefs.prefs.muted_league_ids || []).includes(l.league_id)} onChange={() => toggleMute(l.league_id)} label={`靜音 ${l.league_name}`} />
                  </li>
                ))}
              </ul>
              <p className="px-5 pb-3 text-xs text-slate-400">打開＝這個聯盟的通知全部不收（站內與推播都不會有）。</p>
            </section>
          )}
          <section className={card}>
            <h2 className="border-b border-slate-200 px-5 py-3 text-base font-black text-slate-900 dark:border-white/10 dark:text-white">手機／電腦推播</h2>
            <div className="space-y-3 px-5 py-4 text-sm text-slate-700 dark:text-slate-200">
              {!prefs.push_ready && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">伺服器還沒設定推播金鑰，目前只有站內通知。</p>}
              <p className="text-xs text-slate-500 dark:text-slate-400">iPhone、Android、Windows、Mac、Linux 怎麼開啟推播？<Link href="/notifications/guide" data-testid="push-guide-link" className="font-bold text-cyan-700 underline dark:text-cyan-300">看教學（各平台步驟）</Link></p>
              {env?.needsInstall && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">iPhone／iPad 要先<Link href="/notifications/guide" className="font-bold underline">把網站加到主畫面</Link>，再從主畫面的圖示開啟，才能開啟推播。</p>}
              {env && !env.supported && !env.needsInstall && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">這個瀏覽器不支援推播。建議用 Chrome、Edge 或 Safari。</p>}
              {env?.permission === 'denied' && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700 dark:bg-red-500/10 dark:text-red-300">通知權限被封鎖了，要先到瀏覽器／手機設定把這個網站的通知改成「允許」（<Link href="/notifications/guide#denied" className="font-bold underline">怎麼改</Link>）。</p>}
              <div className="flex items-center justify-between gap-4">
                <span><span className="block font-bold">這台裝置</span><span className="block text-xs text-slate-500 dark:text-slate-400">{subscribed ? '✅ 已開啟推播' : '尚未開啟推播'}　（你的帳號共 {prefs.devices} 台裝置開啟）</span></span>
                {subscribed
                  ? <button type="button" onClick={turnOff} disabled={busy} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/5">關閉</button>
                  : <button type="button" data-testid="enable-push" onClick={turnOn} disabled={busy || !prefs.push_ready} className="rounded-xl bg-cyan-600 px-3 py-2 text-sm font-bold text-white hover:bg-cyan-500 disabled:opacity-50 dark:bg-cyan-500 dark:text-slate-950">開啟推播</button>}
              </div>
              {subscribed && myHash && !(prefs.device_list || []).some((d) => d.hash === myHash) && (
                <div data-testid="device-stale" className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  <span>這台裝置的推播登記已失效（伺服器上找不到），目前收不到通知。</span>
                  <button type="button" onClick={turnOn} disabled={busy} className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50">重新登記這台</button>
                </div>
              )}
              <div data-testid="device-list">
                <p className="mb-1.5 font-bold">已開啟推播的裝置（{(prefs.device_list || []).length}）</p>
                {(prefs.device_list || []).length === 0
                  ? <p className="text-xs text-slate-500 dark:text-slate-400">還沒有任何裝置。</p>
                  : (
                    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-white/10 dark:border-white/10">
                      {prefs.device_list.map((d) => (
                        <li key={d.id} data-testid="device-row" className="flex items-center justify-between gap-3 px-3 py-2.5">
                          <span className="min-w-0">
                            <span className="block truncate font-semibold">{d.label}{d.hash === myHash && <span className="ml-2 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-bold text-cyan-700 dark:text-cyan-300">這台</span>}</span>
                            <span className="block text-xs text-slate-500 dark:text-slate-400">開啟於 {new Date(d.created_at).toLocaleString('zh-TW', TIME_FMT)}{d.last_ok_at ? `・最近送達 ${new Date(d.last_ok_at).toLocaleString('zh-TW', TIME_FMT)}` : ''}</span>
                          </span>
                          <button type="button" data-testid="device-remove" onClick={() => setRemoveTarget(d)} disabled={busy} className="shrink-0 rounded-lg border border-red-300 px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-500/40 dark:text-red-300 dark:hover:bg-red-500/10">移除</button>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
              <div className="flex items-center justify-between gap-4">
                <span><span className="block font-bold">全部裝置的推播總開關</span><span className="block text-xs text-slate-500 dark:text-slate-400">關閉後仍會收到站內通知，只是不會跳出推播</span></span>
                <Toggle on={!!prefs.prefs.push_enabled} onChange={(v) => savePref({ push_enabled: v })} label="推播總開關" />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={sendTest} disabled={busy || !prefs.devices} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/5">送一則測試通知</button>
                <Link href="/notifications/guide" className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-cyan-700 hover:bg-slate-100 dark:border-white/15 dark:text-cyan-300 dark:hover:bg-white/5">📱 加到主畫面教學</Link>
              </div>
            </div>
          </section>
        </div>
      ))}

      <ConfirmDialog
        open={!!removeTarget}
        title="移除這台裝置？"
        confirmText="移除"
        tone="danger"
        busy={busy}
        onConfirm={removeDevice}
        onCancel={() => setRemoveTarget(null)}
      >
        {removeTarget?.hash === myHash
          ? '移除後這台裝置就收不到推播，之後可以再按「開啟推播」。'
          : `「${removeTarget?.label || ''}」移除後就收不到推播，在那台裝置上再開啟一次就能恢復。`}
      </ConfirmDialog>
    </div>
  )
}
