// Navbar.js — 左側導覽列
// 桌面：固定在左側的側邊欄（寬 16rem）；手機：頂部精簡列 + 從左側滑出的抽屜（內容與桌面相同）。
// 側邊欄永遠是深色，與頁面的深／淺色主題無關。
'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useRouter } from '@/lib/client/navigation'
import { useEffect, useState, useCallback, useRef } from 'react'
import { fetchManagerLeagues } from '@/lib/client/api/membership'
import { clearHomeBootstrapCache, clearNavbarBootstrapCache, getNavbarBootstrap, getNavbarBootstrapFetchedAt } from '@/lib/client/api/leagueRead'
import { createLeaguesRefresher } from '@/lib/client/navbarLeaguesRefresh'
import { getCreateLeagueDisabled } from '@/lib/client/systemSettingsClient'
import useCreateCutoff from '@/hooks/useCreateCutoff'
import { clearUsernameCache, getCurrentUsername } from '@/lib/client/usernameClient'
import { getRoleLabel } from '@/lib/shared/roles'
import ShareGameButton from '@/components/ShareGameButton'
import ThemeToggle from '@/components/ThemeToggle'
import NotificationBell from '@/components/NotificationBell'

// 聯盟狀態點（只用來快速分辨進行中與否）
const STATUS_DOT = {
  'pre-draft': 'bg-amber-400',
  'drafting now': 'bg-amber-400 animate-pulse',
  'post-draft & pre-season': 'bg-sky-400',
  'pre-season': 'bg-sky-400',
  'in season': 'bg-emerald-400',
  'playoffs': 'bg-cyan-400 animate-pulse',
  'post-season': 'bg-cyan-400 animate-pulse',
  'finished': 'bg-slate-500',
}

// 聯盟底下的子頁面
const LEAGUE_PAGES = [
  { key: 'overview', label: '總覽', path: '', match: (p, base) => p === base },
  { key: 'players', label: '球員', path: '/players', match: (p) => p.includes('/players') },
  { key: 'roster', label: '陣容', path: '/roster', match: (p) => p.includes('/roster') },
  { key: 'matchups', label: '對戰', path: '/matchups', match: (p) => p.includes('/matchups') },
  { key: 'record', label: '紀錄', path: '/record_book', match: (p) => p.includes('/record_book') },
  { key: 'settings', label: '聯盟設定', path: '/league_settings', match: (p) => p.includes('/league_settings') || p.includes('/edit_league_settings') },
]

const Icon = ({ d, className = 'w-[18px] h-[18px]' }) => (
  <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" d={d} />
  </svg>
)
const ICONS = {
  home: 'M3 12l9-9 9 9M5 10v10a1 1 0 001 1h3v-6h6v6h3a1 1 0 001-1V10',
  trophy: 'M8 21h8m-4-4v4M7 4h10v5a5 5 0 01-10 0V4zM7 6H4v1a3 3 0 003 3m10-4h3v1a3 3 0 01-3 3',
  plus: 'M12 5v14M5 12h14',
  users: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z',
  chevron: 'M9 5l7 7-7 7',
  clock: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
  book: 'M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253',
  copy: 'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 4h8a2 2 0 012 2v8a2 2 0 01-2 2h-8a2 2 0 01-2-2v-8a2 2 0 012-2z',
  user: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z',
  admin: 'M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4',
  logout: 'M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 18L18 6M6 6l12 12',
}

export default function Navbar() {
  const router = useRouter()
  const pathname = usePathname()
  const [userName, setUserName] = useState('')
  const [userId, setUserId] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [leagues, setLeagues] = useState([])
  const [taiwanTime, setTaiwanTime] = useState('')
  const [createLeagueDisabled, setCreateLeagueDisabled] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [expandedIds, setExpandedIds] = useState([])
  const [copyToast, setCopyToast] = useState({ show: false, title: '', description: '', isError: false })

  // 目前所在的聯盟（網址 /league/[leagueId]/...）
  const currentLeagueId = pathname?.match(/^\/league\/([^\/]+)/)?.[1] || null
  // 建立／續開截止後收掉「建立」入口，過了最晚可選開始計分日再收掉「加入公開聯盟」入口（#507）
  const { hideCreate, hideJoin } = useCreateCutoff()

  // 收合狀態：記在瀏覽器，並寫到 <html data-sidebar>，讓版面留白跟著變
  useEffect(() => {
    try { setCollapsed(localStorage.getItem('sidebar') === 'collapsed') } catch (e) { }
  }, [])
  const toggleCollapsed = () => {
    const next = !collapsed
    document.documentElement.classList.add('sidebar-anim')
    setTimeout(() => document.documentElement.classList.remove('sidebar-anim'), 400)
    setCollapsed(next)
    if (next) document.documentElement.dataset.sidebar = 'collapsed'
    else delete document.documentElement.dataset.sidebar
    try { localStorage.setItem('sidebar', next ? 'collapsed' : 'expanded') } catch (e) { }
  }

  // 台灣時間
  useEffect(() => {
    const updateTime = () => {
      setTaiwanTime(new Date().toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }))
    }
    updateTime()
    const interval = setInterval(updateTime, 1000)
    return () => clearInterval(interval)
  }, [])

  // 側欄顯示中的使用者（ref 版）：重讀回來時用它判斷使用者是否已登出或換人
  const userIdRef = useRef('')
  const setCurrentUserId = useCallback((uid) => {
    userIdRef.current = uid || ''
    setUserId(uid || '')
  }, [])

  // 站內切頁、視窗 focus、切回分頁時重讀聯盟清單（30 秒下限、同時只一個、遲到的回應不覆蓋、失敗保留舊清單）。
  // 重讀走 getNavbarBootstrap({ forceRefresh: true })：繞過舊快取，讀到的結果同時更新模組快取，快取與側欄一致。
  const refresherRef = useRef(null)
  if (!refresherRef.current) {
    refresherRef.current = createLeaguesRefresher({
      load: async (uid) => {
        const data = await getNavbarBootstrap({ forceRefresh: true })
        if (data?.isGuest || !data?.user) return { userId: '', leagues: null }
        return { userId: data.user.userId || '', leagues: Array.isArray(data.leagues) ? data.leagues : [] }
      },
      getUserId: () => userIdRef.current,
      apply: (leaguesData) => setLeagues(leaguesData),
      onError: (err) => console.error('Failed to refetch navbar leagues:', err),
    })
  }
  const refetchLeaguesIfStale = useCallback(() => { refresherRef.current.maybeRefresh() }, [])

  const fetchLeagues = useCallback((uid) => {
    fetchManagerLeagues(uid)
      .then((leaguesData) => {
        refresherRef.current.markFetched()
        setLeagues(leaguesData)
      })
      .catch(err => console.error('Failed to fetch leagues:', err))
  }, [])

  const clearUser = useCallback(() => {
    refresherRef.current.reset()
    setCurrentUserId('')
    setUserName('')
    setIsAdmin(false)
    setLeagues([])
  }, [setCurrentUserId])

  const hydrateFromLegacy = useCallback(async () => {
    try {
      setCreateLeagueDisabled(await getCreateLeagueDisabled())
      const currentUser = await getCurrentUsername()

      if (!currentUser || !currentUser.name) {
        clearUser()
        return
      }
      setCurrentUserId(currentUser.userId)
      setUserName(currentUser.name)
      setIsAdmin(currentUser.is_admin || false)
      fetchLeagues(currentUser.userId)
    } catch (err) {
      console.error('Failed to fetch navbar legacy data:', err)
      clearUser()
    }
  }, [fetchLeagues, clearUser, setCurrentUserId])

  const hydrateFromBootstrap = useCallback(async (forceRefresh = false) => {
    try {
      const data = await getNavbarBootstrap({ forceRefresh })
      setCreateLeagueDisabled(Boolean(data.createLeagueDisabled))

      if (data.isGuest || !data.user) {
        clearUser()
        return
      }
      refresherRef.current.markFetched(getNavbarBootstrapFetchedAt() || Date.now())
      setCurrentUserId(data.user.userId || '')
      setUserName(data.user.name || '')
      setIsAdmin(Boolean(data.user.is_admin))
      setLeagues(data.leagues || [])
    } catch (err) {
      await hydrateFromLegacy()
    }
  }, [hydrateFromLegacy, clearUser, setCurrentUserId])

  useEffect(() => {
    hydrateFromBootstrap().finally(() => {
      setIsLoading(false)
      // 初次載入可能用的是模組快取（例如離開選秀頁後側欄重新掛載）：快取超過 30 秒就馬上重讀一次
      refetchLeaguesIfStale()
    })
  }, [hydrateFromBootstrap, refetchLeaguesIfStale])

  // 登入／登出時立即更新
  useEffect(() => {
    const handler = () => hydrateFromBootstrap(true)
    window.addEventListener('auth-changed', handler)
    return () => window.removeEventListener('auth-changed', handler)
  }, [hydrateFromBootstrap])

  // 聯盟被刪除或退出時更新清單
  useEffect(() => {
    const handler = () => { if (userId) fetchLeagues(userId) }
    window.addEventListener('leagues-changed', handler)
    return () => window.removeEventListener('leagues-changed', handler)
  }, [userId, fetchLeagues])

  // 站內切頁時重讀聯盟清單（距離上次成功讀取未滿 30 秒就不讀）
  useEffect(() => {
    refetchLeaguesIfStale()
  }, [pathname, refetchLeaguesIfStale])

  // 視窗重新取得焦點、分頁切回來時重讀（同樣套用 30 秒下限；兩個事件常一起發生，只會送一次）
  useEffect(() => {
    const onFocus = () => refetchLeaguesIfStale()
    const onVisibility = () => { if (document.visibilityState === 'visible') refetchLeaguesIfStale() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [refetchLeaguesIfStale])

  // 換頁時收起手機抽屜與使用者選單
  useEffect(() => {
    setMobileOpen(false)
    setUserMenuOpen(false)
  }, [pathname])

  // 點選單外面就關閉使用者選單
  useEffect(() => {
    if (!userMenuOpen) return
    const handleClickOutside = (e) => { if (!e.target.closest('.user-menu-area')) setUserMenuOpen(false) }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [userMenuOpen])

  // 手機抽屜開啟時鎖住背景捲動
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [mobileOpen])

  useEffect(() => {
    if (!copyToast.show) return
    const timer = setTimeout(() => setCopyToast((prev) => ({ ...prev, show: false })), 2500)
    return () => clearTimeout(timer)
  }, [copyToast.show])

  const handleLogout = async () => {
    await fetch('/api/logout', { method: 'POST' })
    clearHomeBootstrapCache()
    clearNavbarBootstrapCache()
    clearUsernameCache()
    clearUser()
    localStorage.removeItem('user_id')
    window.dispatchEvent(new Event('notifications-changed')) // 鈴鐺重新確認登入狀態（已登出就隱藏）
    router.push('/login')
  }

  const handleCopyUserId = async () => {
    if (!userId) {
      setCopyToast({ show: true, title: '複製失敗', description: '使用者 ID 還沒載入完成，請稍後再試。', isError: true })
      return
    }
    try {
      await navigator.clipboard.writeText(userId)
      setUserMenuOpen(false)
      setCopyToast({ show: true, title: '已複製', description: `使用者 ID：${userId}`, isError: false })
    } catch (err) {
      console.error('Failed to copy user ID:', err)
      setCopyToast({ show: true, title: '複製失敗', description: '無法自動複製，請手動複製。', isError: true })
    }
  }

  const toggleExpanded = (leagueId) => {
    setExpandedIds((prev) => prev.includes(leagueId) ? prev.filter((id) => id !== leagueId) : [...prev, leagueId])
  }
  const isExpanded = (leagueId) => leagueId === currentLeagueId || expandedIds.includes(leagueId)

  // ── 側邊欄內容（桌面側邊欄與手機抽屜共用）──────────────────────────
  const itemBase = 'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors'
  const itemIdle = 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
  const itemActive = 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'

  const renderSidebarBody = ({ desktop = false, rail = false } = {}) => (
    <>
      {/* 品牌 */}
      <a href="/home" title="CPBL Fantasy" className={`flex items-center gap-3 h-16 shrink-0 border-b border-slate-200 dark:border-slate-800 group ${rail ? 'justify-center' : 'px-5'}`}>
        <span className="flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 to-sky-600 text-lg shadow-lg shadow-cyan-500/20">⚾</span>
        {!rail && <span className="text-[15px] font-black tracking-wider text-slate-900 dark:text-white group-hover:text-cyan-600 dark:group-hover:text-cyan-300 transition-colors">CPBL FANTASY</span>}
      </a>

      {/* 導覽 */}
      <nav className={`flex-1 overflow-y-auto py-4 space-y-5 ${rail ? 'px-2' : 'px-3'}`}>
        <div className="space-y-1">
          <a href="/home" title="首頁" className={`${itemBase} ${rail ? 'justify-center px-0' : ''} ${pathname === '/home' ? itemActive : itemIdle}`}>
            <Icon d={ICONS.home} />
            {!rail && '首頁'}
          </a>
          {userName && (
            <Link href="/history" title="歷史賽季" data-testid="nav-history" className={`${itemBase} ${rail ? 'justify-center px-0' : ''} ${(pathname || '').startsWith('/history') ? itemActive : itemIdle}`}>
              <Icon d={ICONS.clock} />
              {!rail && '歷史賽季'}
            </Link>
          )}
          {userName && (
            <Link href="/rating" title="積分排行" data-testid="nav-rating" className={`${itemBase} ${rail ? 'justify-center px-0' : ''} ${(pathname || '').startsWith('/rating') ? itemActive : itemIdle}`}>
              <Icon d={ICONS.trophy} />
              {!rail && '積分排行'}
            </Link>
          )}
          <Link href="/guide" title="使用教學" data-testid="nav-guide" className={`${itemBase} ${rail ? 'justify-center px-0' : ''} ${(pathname || '').startsWith('/guide') ? itemActive : itemIdle}`}>
            <Icon d={ICONS.book} />
            {!rail && '使用教學'}
          </Link>
          <ShareGameButton rail={rail} itemClass={`${itemBase} ${itemIdle}`} />
        </div>

        {userName && (
          <div>
            <div className={`flex items-center mb-2 ${rail ? 'justify-center' : 'justify-between px-3'}`}>
              {rail ? <span className="w-6 border-t border-slate-200 dark:border-slate-800"></span> : <span className="text-[11px] font-bold tracking-[0.15em] text-slate-500">我的聯盟</span>}
              {!rail && (!hideJoin || !hideCreate) && (
                <div className="flex items-center gap-1">
                  {!hideJoin && (
                    <a href="/public_league" title="加入公開聯盟" data-testid="nav-join-public" className="p-1 rounded-md text-slate-500 hover:text-cyan-600 dark:hover:text-cyan-300 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors">
                      <Icon d={ICONS.users} className="w-4 h-4" />
                    </a>
                  )}
                  {!hideCreate && (
                    <a
                      href={createLeagueDisabled ? undefined : '/create_league'}
                      title={createLeagueDisabled ? '管理員目前暫停開放建立聯盟' : '建立新聯盟'}
                      data-testid="nav-create-league"
                      className={`p-1 rounded-md transition-colors ${createLeagueDisabled ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed' : 'text-slate-500 hover:text-cyan-600 dark:hover:text-cyan-300 hover:bg-slate-100 dark:hover:bg-white/5'}`}
                    >
                      <Icon d={ICONS.plus} className="w-4 h-4" />
                    </a>
                  )}
                </div>
              )}
            </div>

            {rail ? (
              <ul className="space-y-1.5">
                {leagues.map((league) => {
                  const isCurrent = league.league_id === currentLeagueId
                  return (
                    <li key={league.league_id} className="relative">
                      <a
                        href={`/league/${league.league_id}`}
                        title={league.league_name}
                        className={`flex items-center justify-center h-10 rounded-lg text-sm font-black transition-colors ${isCurrent ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'}`}
                      >
                        {String(league.league_name || '?').charAt(0).toUpperCase()}
                      </a>
                      <span className={`absolute top-1 right-1.5 w-2 h-2 rounded-full ${STATUS_DOT[league.status] || 'bg-slate-500'}`}></span>
                    </li>
                  )
                })}
              </ul>
            ) : leagues.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">
                {isLoading ? '載入中…' : '還沒有加入任何聯盟'}
              </p>
            ) : (
              <ul className="space-y-1">
                {leagues.map((league) => {
                  const expanded = isExpanded(league.league_id)
                  const isCurrent = league.league_id === currentLeagueId
                  const base = `/league/${league.league_id}`
                  return (
                    <li key={league.league_id}>
                      <button
                        type="button"
                        onClick={() => toggleExpanded(league.league_id)}
                        className={`w-full ${itemBase} ${isCurrent ? 'text-slate-900 dark:text-white' : itemIdle} justify-between`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <span className={`shrink-0 w-2 h-2 rounded-full ${STATUS_DOT[league.status] || 'bg-slate-500'}`}></span>
                          <span className="truncate font-semibold">{league.league_name}</span>
                          {league.season_year && <span className="shrink-0 rounded border border-slate-300 px-1 text-[10px] font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400">{league.season_year}</span>}
                        </span>
                        <Icon d={ICONS.chevron} className={`shrink-0 w-3.5 h-3.5 text-slate-500 transition-transform ${expanded ? 'rotate-90' : ''}`} />
                      </button>

                      {expanded && (
                        <ul className="mt-1 mb-2 ml-[19px] pl-3 border-l border-slate-200 dark:border-slate-800 space-y-0.5">
                          {LEAGUE_PAGES.map((page) => {
                            const active = isCurrent && page.match(pathname || '', base)
                            return (
                              <li key={page.key}>
                                <a
                                  href={`${base}${page.path}`}
                                  className={`block rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors ${active ? itemActive : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'}`}
                                >
                                  {page.label}
                                </a>
                              </li>
                            )
                          })}
                          {league.status === 'finished' && (
                            <li>
                              <Link
                                href={`/history/${league.league_id}`}
                                data-testid="nav-league-history"
                                className={`block rounded-md px-3 py-1.5 text-[13px] font-semibold transition-colors ${(pathname || '').startsWith(`/history/${league.league_id}`) ? itemActive : 'text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10'}`}
                              >
                                歷史賽季 →
                              </Link>
                            </li>
                          )}
                          {league.role && (
                            <li className="px-3 pt-1 text-[11px] text-slate-400 dark:text-slate-600">我的身分：{getRoleLabel(league.role)}</li>
                          )}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
      </nav>

      {/* 底部：時間、主題、使用者 */}
      <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-3 space-y-3">
        <div className={`flex items-center gap-2 ${rail ? 'flex-col' : 'justify-between'}`}>
          {!rail && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Icon d={ICONS.clock} className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <span>台灣時間</span>
              <span className="font-bold text-slate-900 dark:text-white tabular-nums">{taiwanTime}</span>
            </div>
          )}
          <div className={`flex items-center gap-1 ${rail ? 'flex-col' : ''}`}>
            <NotificationBell className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors" />
            <ThemeToggle className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors" />
            {desktop && (
              <button
                type="button"
                onClick={toggleCollapsed}
                title={rail ? '展開側邊欄' : '收合側邊欄'}
                aria-label={rail ? '展開側邊欄' : '收合側邊欄'}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors"
              >
                <Icon d="M11 19l-7-7 7-7m8 14l-7-7 7-7" className={`w-4 h-4 transition-transform ${rail ? 'rotate-180' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center gap-3 rounded-xl bg-slate-100 dark:bg-white/5 px-3 py-2.5">
            <div className="w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-700 animate-pulse"></div>
            <div className="w-24 h-4 bg-slate-200 dark:bg-slate-700 rounded animate-pulse"></div>
          </div>
        ) : userName ? (
          <div className="relative user-menu-area">
            {userMenuOpen && (
              <div className={`absolute bottom-full left-0 mb-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden z-10 ${rail ? 'w-56' : 'right-0'}`}>
                <button onClick={handleCopyUserId} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors text-left">
                  <Icon d={ICONS.copy} className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  複製我的使用者 ID
                </button>
                <Link href="/profile" className="flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors">
                  <Icon d={ICONS.user} className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                  個人資料設定
                </Link>
                <Link href="/feedback" className="flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors">
                  <Icon d={ICONS.user} className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  意見反映
                </Link>
                {isAdmin && (
                  <Link href="/admin" className="flex items-center gap-3 px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors">
                    <Icon d={ICONS.admin} className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    網站後台
                  </Link>
                )}
                <button onClick={handleLogout} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-600 dark:text-red-300 hover:bg-red-500/10 transition-colors text-left border-t border-slate-200 dark:border-slate-800">
                  <Icon d={ICONS.logout} className="w-4 h-4" />
                  登出
                </button>
              </div>
            )}
            <button
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              title={rail ? userName : undefined}
              className={`w-full flex items-center gap-3 rounded-xl bg-slate-100 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 py-2.5 transition-colors text-left ${rail ? 'justify-center px-0' : 'px-3'}`}
            >
              <span className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-br from-cyan-400 to-sky-600 flex items-center justify-center text-sm font-black text-white">
                {userName.charAt(0).toUpperCase()}
              </span>
              {!rail && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-slate-900 dark:text-white">{userName}</span>
                    <span className="block text-[11px] text-slate-500">{isAdmin ? '網站管理員' : '玩家'}</span>
                  </span>
                  <Icon d="M5 15l7-7 7 7" className={`shrink-0 w-4 h-4 text-slate-500 transition-transform ${userMenuOpen ? '' : 'rotate-180'}`} />
                </>
              )}
            </button>
          </div>
        ) : (
          <Link href="/login" title="登入" className="block w-full text-center rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950 font-bold text-sm py-2.5 transition-colors shadow-lg shadow-cyan-500/20">
            {rail ? '→' : '登入'}
          </Link>
        )}
      </div>
    </>
  )

  return (
    <>
      {/* 桌面：固定側邊欄 */}
      <aside className="sidebar-aside hidden lg:flex fixed inset-y-0 left-0 z-40 w-64 flex-col bg-white/90 backdrop-blur-xl dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200">
        {renderSidebarBody({ desktop: true, rail: collapsed })}
      </aside>

      {/* 手機：頂部精簡列 */}
      <header className="lg:hidden sticky top-0 z-50 flex items-center justify-between h-14 px-3 bg-white/90 backdrop-blur-xl dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white">
        <a href="/home" className="flex items-center gap-2.5">
          <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-sky-600 text-base">⚾</span>
          <span className="text-sm font-black tracking-wider">CPBL FANTASY</span>
        </a>
        <div className="flex items-center gap-1">
          <NotificationBell className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors" />
          <ThemeToggle className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors" />
          <button onClick={() => setMobileOpen(true)} aria-label="開啟選單" className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors">
            <Icon d={ICONS.menu} className="w-6 h-6" />
          </button>
        </div>
      </header>

      {/* 手機：左側滑出抽屜 */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[999] lg:hidden" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm"></div>
          <div className="absolute left-0 top-0 h-full w-72 max-w-[85vw] flex flex-col bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setMobileOpen(false)} aria-label="關閉選單" className="absolute top-3.5 right-3 p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white z-10">
              <Icon d={ICONS.close} className="w-5 h-5" />
            </button>
            {renderSidebarBody()}
          </div>
        </div>
      )}

      {copyToast.show && (
        <div className="fixed top-20 right-4 z-[1001]">
          <div className={`max-w-sm rounded-xl border px-4 py-3 shadow-2xl backdrop-blur-md ${copyToast.isError
            ? 'bg-red-600/90 border-red-400/40 text-red-50'
            : 'bg-emerald-600/90 border-emerald-400/40 text-emerald-50'}`}>
            <div className="font-bold text-sm">{copyToast.title}</div>
            <div className="text-xs mt-1 opacity-90 break-all">{copyToast.description}</div>
          </div>
        </div>
      )}
    </>
  )
}
