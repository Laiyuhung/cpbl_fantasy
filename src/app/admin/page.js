'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import PageLoader from '@/components/PageLoader'
import { FormHero } from '@/components/leagueForm/ui'
import { getUsernameInfo } from '@/lib/usernameClient'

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
    "href": "/admin/cpbl-box",
    "icon": "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
    "title": "官網比賽數據",
    "desc": "列出兩張賽程表的全部比賽（一軍／二軍／春訓），查看官網即時數據"
  },
  {
    "href": "/admin/live-sync",
    "icon": "M13 10V3L4 14h7v7l9-11h-7z",
    "title": "即時同步監控",
    "desc": "比賽中自動抓官網數據：開關、頻率、Scrape.do 額度與執行紀錄"
  },
  {
    "href": "/admin/schedule-weeks",
    "icon": "M4 6h16M4 10h16M4 14h16M4 18h16",
    "title": "週次管理",
    "desc": "管理 2027 起的對戰週與異動週"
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
    "href": "/admin/final-standings",
    "icon": "M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z",
    "title": "最終排名",
    "desc": "管理各聯盟的最終排名"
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
    "href": "/admin/stats-verify",
    "icon": "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4",
    "title": "2025 數據核對",
    "desc": "核對並登錄 2025 年球員打擊與投球數據"
  },
  {
    "href": "/admin/league-monitor",
    "icon": "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
    "title": "聯盟監控",
    "desc": "查看所有聯盟的狀態、成員與設定"
  },
  {
    "href": "/admin/playoff-schedule",
    "icon": "M8 7V3m8 4V3M5 11h14M7 21h10a2 2 0 002-2v-6a2 2 0 00-2-2H7a2 2 0 00-2 2v6a2 2 0 002 2z",
    "title": "季後賽賽程核准",
    "desc": "預覽、調整並核准季後賽輪次，再寫入 league_matchups"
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
    "href": "/admin/maintenance",
    "icon": "M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4c-.77-1.33-2.69-1.33-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z",
    "title": "維護模式",
    "desc": "開關維護模式，立即暫停一般使用者的存取"
  },
  {
    "href": "/admin/notifications",
    "icon": "M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9",
    "title": "通知總開關",
    "desc": "一鍵開關所有人的通知（站內通知與手機推播）"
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

  useEffect(() => {
    checkAdminStatus()
  }, [])

  const checkAdminStatus = async () => {
    try {
      const data = await getUsernameInfo()

      if (!(data?.is_admin ?? data?.isAdmin)) {
        alert('你沒有管理員權限')
        router.push('/home')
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
    } catch (err) {
      console.error('Failed to check admin status:', err)
      alert('無法確認權限')
      router.push('/home')
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <PageLoader text="載入中…" />
    )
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
      alert('更新球員照片模式失敗')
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
      alert('更新建立聯盟開關失敗')
    } finally {
      setCreateLeagueLoading(false)
    }
  }

  const switches = [
    {
      key: 'photo',
      title: '球員照片隱私模式',
      desc: '開啟後，所有頁面的球員照片都會換成預設頭像（姓氏＋球隊顏色），避免肖像權問題。',
      on: forceDefaultPlayerPhoto,
      loading: privacyLoading,
      onToggle: handleTogglePhotoPrivacy,
      onLabel: '已開啟（點擊關閉）',
      offLabel: '已關閉（點擊開啟）',
    },
    {
      key: 'create',
      title: '建立聯盟開關',
      desc: '停用後，使用者無法進入建立聯盟頁，所有建立聯盟按鈕也會停用。',
      on: createLeagueDisabled,
      loading: createLeagueLoading,
      onToggle: handleToggleCreateLeague,
      onLabel: '已停用建立（點擊恢復）',
      offLabel: '開放建立中（點擊停用）',
    },
  ]

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <FormHero eyebrow="網站管理" title="後台管理" subtitle="管理系統設定與資料" />

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {switches.map((sw) => (
          <div key={sw.key} className="rounded-2xl border border-slate-200 bg-white/90 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{sw.title}</h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{sw.desc}</p>
              </div>
              <button
                onClick={sw.onToggle}
                disabled={sw.loading}
                className={`shrink-0 rounded-lg px-4 py-2 text-sm font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${sw.on ? 'bg-red-600 hover:bg-red-500' : 'bg-emerald-600 hover:bg-emerald-500'}`}
              >
                {sw.loading ? '更新中…' : sw.on ? sw.onLabel : sw.offLabel}
              </button>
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
