'use client'

import { useEffect, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'
import { FormHero, StateScreen } from '@/components/leagueForm/ui'
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'
import { getUsernameInfo } from '@/lib/client/usernameClient'

// 後台各功能入口
const ADMIN_CARDS = [
  {
    "href": "/admin/player_manage",
    "icon": "M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z",
    "title": "球員管理",
    "desc": "管理球員名單：新增、編輯、刪除球員資料"
  },
  {
    "href": "/admin/cpbl-schedule",
    "icon": "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
    "title": "中職賽程",
    "desc": "檢視與管理中職比賽賽程"
  },
  {
    "href": "/admin/cpbl-data",
    "icon": "M13 10V3L4 14h7v7l9-11h-7z",
    "title": "中職數據（即時同步／官網比賽）",
    "desc": "即時同步監控（開關、頻率、額度、執行紀錄）與全季每場抓取狀況、查看官網數據、手動補抓"
  },
  {
    "href": "/admin/schedule-weeks",
    "icon": "M4 6h16M4 10h16M4 14h16M4 18h16",
    "title": "週次管理",
    "desc": "管理 2027 起的對戰週與異動週"
  },
  {
    "href": "/admin/cron-health",
    "icon": "M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
    "title": "排程健康",
    "desc": "資料庫排程的最後成功／失敗時間，一眼看出哪個排程壞了"
  },
  {
    "href": "/admin/quota",
    "icon": "M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z",
    "title": "額度管理",
    "desc": "查看與手動補發、扣回每位玩家的建立聯盟額度"
  },
  {
    "href": "/admin/stats-entry",
    "icon": "M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
    "title": "數據登錄",
    "desc": "批次登錄打擊與投球數據"
  },
  {
    "href": "/admin/cpbl-transactions",
    "icon": "M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4",
    "title": "中職升降登錄",
    "desc": "管理中職球員的升一軍、降二軍與註冊異動"
  },
  {
    "href": "/admin/starting-lineup",
    "icon": "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01",
    "title": "先發名單",
    "desc": "登錄每日先發投手與打序"
  },
  {
    "href": "/admin/league-monitor",
    "icon": "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
    "title": "聯盟監控／最終排名",
    "desc": "查看所有聯盟的狀態、成員與設定，並登錄聯盟的最終排名"
  },
  {
    "href": "/admin/managers-monitor",
    "icon": "M5.121 17.804A9 9 0 1118.88 6.196M15 11a3 3 0 11-6 0 3 3 0 016 0zm-3 9a8.962 8.962 0 01-6.879-3.196",
    "title": "玩家帳號監控",
    "desc": "查看 managers 表的驗證、token 與帳號狀態"
  },
  {
    "href": "/admin/schedule-delay",
    "icon": "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2zm3-6h8",
    "title": "賽程順延系統",
    "desc": "把 fantasy 週次順延一週，並同步賽程與對戰日期"
  },
  {
    "href": "/admin/announcements",
    "icon": "M11 5.882A1 1 0 0111.894 5h4.212A2 2 0 0118 7v10a2 2 0 01-1.894 2h-4.212A1 1 0 0111 18.118l-4-2A1 1 0 016 15.236V8.764a1 1 0 011-1.882l4-2zM6 9v6",
    "title": "公告管理",
    "desc": "建立、編輯並發佈給所有使用者的系統公告"
  },
  {
    "href": "/admin/feedback",
    "icon": "M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z",
    "title": "意見反映",
    "desc": "查看玩家送出的意見並回覆（玩家會收到通知）"
  }
]


export default function AdminPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [forceDefaultPlayerPhoto, setForceDefaultPlayerPhoto] = useState(false)
  const [privacyLoading, setPrivacyLoading] = useState(false)
  const [createLeagueDisabled, setCreateLeagueDisabled] = useState(false)
  const [createLeagueLoading, setCreateLeagueLoading] = useState(false)
  const [maintenanceOn, setMaintenanceOn] = useState(false)
  const [maintenanceLoading, setMaintenanceLoading] = useState(false)
  const [notificationsOn, setNotificationsOn] = useState(true)
  const [notificationsLoading, setNotificationsLoading] = useState(false)
  const [renewOn, setRenewOn] = useState(false)
  const [confirmCfg, setConfirmCfg] = useState(null) // { title, text, okLabel, danger, onOk }
  const [switchError, setSwitchError] = useState('')
  const [accessError, setAccessError] = useState(null) // { title, text }：不是管理員／無法確認權限時顯示的畫面
  const [renewLoading, setRenewLoading] = useState(false)

  useEffect(() => {
    checkAdminStatus()
  }, [])

  const checkAdminStatus = async () => {
    try {
      const data = await getUsernameInfo()

      if (!(data?.is_admin ?? data?.isAdmin)) {
        setAccessError({ title: '你沒有管理員權限', text: '這個頁面只有網站管理員能使用。如果你認為這是錯的，請聯絡網站管理員。' })
        return
      }

      setIsAdmin(true)

      const privacyRes = await fetch('/api/admin/photo-privacy')
      const privacyData = await privacyRes.json()
      if (privacyData?.success) {
        setForceDefaultPlayerPhoto(Boolean(privacyData.forceDefaultPlayerPhoto))
      }

      const createLeagueRes = await fetch('/api/system-settings/create-league')
      const createLeagueData = await createLeagueRes.json()
      if (createLeagueData?.success) {
        setCreateLeagueDisabled(Boolean(createLeagueData.disabled))
      }

      const [mRes, nRes, rRes] = await Promise.all([
        fetch('/api/admin/maintenance').then((r) => r.json()).catch(() => null),
        fetch('/api/admin/notifications-switch', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
        fetch('/api/admin/renew-switch', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      ])
      if (rRes?.success) setRenewOn(Boolean(rRes.enabled))
      if (mRes?.success) setMaintenanceOn(Boolean(mRes.underMaintenance))
      if (nRes?.success) setNotificationsOn(nRes.enabled !== false)
    } catch (err) {
      console.error('Failed to check admin status:', err)
      setAccessError({ title: '無法確認權限', text: '暫時無法確認你的管理員身分，請重新整理頁面，或稍後再試。' })
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <PageLoader text="載入中…" />
    )
  }

  if (accessError) {
    return <StateScreen tone="red" title={accessError.title} text={accessError.text} actionLabel="回首頁" onAction={() => router.push('/home')} />
  }

  if (!isAdmin) {
    return null
  }

  const handleTogglePhotoPrivacy = async () => {
    const nextValue = !forceDefaultPlayerPhoto
    setPrivacyLoading(true)
    try {
      const res = await fetch('/api/admin/photo-privacy', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceDefaultPlayerPhoto: nextValue }),
      })
      const data = await res.json()
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || '更新設定失敗')
      }
      setForceDefaultPlayerPhoto(Boolean(data.forceDefaultPlayerPhoto))
    } catch (err) {
      console.error('Failed to update photo privacy:', err)
      setSwitchError('更新球員照片模式失敗，請稍後再試')
    } finally {
      setPrivacyLoading(false)
    }
  }

  const handleToggleCreateLeague = async () => {
    const nextValue = !createLeagueDisabled
    setCreateLeagueLoading(true)
    try {
      const res = await fetch('/api/system-settings/create-league', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disabled: nextValue }),
      })
      const data = await res.json()
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || '更新設定失敗')
      }
      setCreateLeagueDisabled(Boolean(data.disabled))
    } catch (err) {
      console.error('Failed to update create league lock:', err)
      setSwitchError('更新建立聯盟開關失敗，請稍後再試')
    } finally {
      setCreateLeagueLoading(false)
    }
  }

  const postSwitch = async (url, body, apply, setBusy, failMsg) => {
    setBusy(true)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json()
      if (!res.ok || !data?.success) throw new Error(data?.error || failMsg)
      apply()
    } catch (err) {
      console.error(failMsg, err)
      setSwitchError(`${failMsg}：${err.message || ''}`)
    } finally {
      setBusy(false)
    }
  }

  const handleToggleMaintenance = () => {
    const next = !maintenanceOn
    const run = () => postSwitch('/api/admin/maintenance', { enabled: next }, () => setMaintenanceOn(next), setMaintenanceLoading, '更新維護模式失敗')
    if (!next) return run()
    setConfirmCfg({ title: '開啟維護模式？', text: '開啟後，所有非管理員會被導向維護頁面、API 回 503；管理員仍可使用。', okLabel: '開啟維護模式', danger: true, onOk: run })
  }

  const handleToggleNotifications = () => {
    const next = !notificationsOn
    const run = () => postSwitch('/api/admin/notifications-switch', { enabled: next }, () => setNotificationsOn(next), setNotificationsLoading, '更新通知開關失敗')
    if (next) return run()
    setConfirmCfg({ title: '關閉所有人的通知？', text: '關閉期間不會產生任何新通知，也不會推播；已經有的通知仍可看，重新開啟後不補發。', okLabel: '關閉通知', danger: true, onOk: run })
  }

  const handleToggleRenew = () => {
    const next = !renewOn
    const run = () => postSwitch('/api/admin/renew-switch', { enabled: next }, () => setRenewOn(next), setRenewLoading, '更新續開開關失敗')
    if (!next) return run()
    setConfirmCfg({ title: '開放續開聯盟？', text: '開放後，已結束聯盟的管理員就能續開下一個賽季（會沿用設定並可邀請原玩家）。想先暫停時，可以隨時再關閉。', okLabel: '開放續開', onOk: run })
  }

  // checked＝滑桿往右（亮起來）；tone＝亮起來時的顏色（維護模式是警示色）；status＝右邊的狀態文字
  const switches = [
    {
      key: 'photo',
      title: '球員照片隱私模式',
      desc: '開啟後，所有頁面的球員照片都會換成預設頭像（姓氏＋球隊顏色），避免肖像權問題。',
      checked: forceDefaultPlayerPhoto,
      loading: privacyLoading,
      onToggle: handleTogglePhotoPrivacy,
      status: forceDefaultPlayerPhoto ? '已開啟' : '已關閉',
    },
    {
      key: 'create',
      title: '建立聯盟開關',
      desc: '關閉後，使用者無法進入建立聯盟頁，所有建立聯盟按鈕也會停用。',
      checked: !createLeagueDisabled,
      loading: createLeagueLoading,
      onToggle: handleToggleCreateLeague,
      status: createLeagueDisabled ? '已停用建立' : '開放建立中',
    },
    {
      key: 'renew',
      title: '續開聯盟開關',
      desc: '預設關閉。開啟後，已結束聯盟的管理員才能續開下一個賽季（網站管理員不受限）；關閉時聯盟頁只顯示「尚未開放」。',
      checked: renewOn,
      loading: renewLoading,
      onToggle: handleToggleRenew,
      status: renewOn ? '開放續開中' : '尚未開放',
    },
    {
      key: 'maintenance',
      title: '維護模式',
      desc: '開啟後，所有非管理員會被導向維護頁面、API 回 503；管理員仍可使用，最多 5 秒內生效。',
      checked: maintenanceOn,
      tone: 'danger',
      loading: maintenanceLoading,
      onToggle: handleToggleMaintenance,
      status: maintenanceOn ? '維護中' : '運作中',
    },
    {
      key: 'notifications',
      title: '通知總開關',
      desc: '關閉後，所有人都不會再產生新通知與推播（已有的通知仍可看）；重新開啟後不補發。',
      checked: notificationsOn,
      loading: notificationsLoading,
      onToggle: handleToggleNotifications,
      status: notificationsOn ? '通知運作中' : '通知已關閉',
    },
  ]

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <FormHero eyebrow="網站管理" title="後台管理" subtitle="管理系統設定與資料" />

      {switchError && (
        <div data-testid="switch-error" onClick={() => setSwitchError('')} className="mt-4 cursor-pointer rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">
          {switchError}（點一下關閉）
        </div>
      )}

      <ModalShell
        isOpen={Boolean(confirmCfg)}
        onClose={() => setConfirmCfg(null)}
        title={confirmCfg?.title || ''}
        maxWidth="max-w-md"
        footer={confirmCfg && (
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmCfg(null)} className={MODAL_GHOST_BTN}>取消</button>
            <button type="button" data-testid="confirm-ok" onClick={() => { const f = confirmCfg.onOk; setConfirmCfg(null); f() }} className={confirmCfg.danger ? 'inline-flex items-center justify-center gap-2 rounded-xl bg-red-500 px-5 py-2 text-sm font-bold text-white shadow-lg shadow-red-500/20 transition-colors hover:bg-red-600' : MODAL_PRIMARY_BTN}>{confirmCfg.okLabel || '確定'}</button>
          </div>
        )}
      >
        <p data-testid="confirm-text" className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">{confirmCfg?.text}</p>
      </ModalShell>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {switches.map((sw) => (
          <div key={sw.key} className="rounded-2xl border border-slate-200 bg-white/90 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{sw.title}</h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{sw.desc}</p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <span className={`text-sm font-bold ${sw.checked ? (sw.tone === 'danger' ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400') : 'text-slate-500 dark:text-slate-400'}`}>
                  {sw.loading ? '更新中…' : sw.status}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={sw.checked}
                  aria-label={sw.title}
                  data-testid={`switch-${sw.key}`}
                  onClick={sw.onToggle}
                  disabled={sw.loading}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${sw.checked ? (sw.tone === 'danger' ? 'bg-red-500' : 'bg-emerald-500') : 'bg-slate-300 dark:bg-slate-600'}`}
                >
                  <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${sw.checked ? 'translate-x-5' : ''}`} />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {ADMIN_CARDS.map((card) => (
          <button
            key={card.href}
            type="button"
            onClick={() => router.push(card.href)}
            className="group rounded-2xl border border-slate-200 bg-white/90 p-5 text-left shadow-sm backdrop-blur transition hover:-translate-y-0.5 hover:border-cyan-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900/70 dark:hover:border-cyan-500/40"
          >
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600 transition-colors group-hover:bg-cyan-100 dark:bg-cyan-500/15 dark:text-cyan-300">
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={card.icon} />
              </svg>
            </div>
            <h2 className="mb-1 text-lg font-bold text-slate-900 dark:text-white">{card.title}</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">{card.desc}</p>
          </button>
        ))}
      </div>
    </div>
  )
}
