'use client'

import Dropdown from '@/components/Dropdown'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { cleanEnglishLastName, englishLastNameError, suggestEnglishLastName } from '@/lib/playerNames'
import { invalidatePlayerEnglishNames } from '@/lib/playerEnglishNames'
import EditableCell from './EditableCell'
import useDialogs from './useDialogs'
import TransferModal from './TransferModal'
import { getUsernameInfo } from '@/lib/usernameClient'
import { errMsg } from '@/lib/clientError'

const TEAM_OPTIONS = ['', '統一獅', '富邦悍將', '樂天桃猿', '中信兄弟', '味全龍', '台鋼雄鷹'].map((t) => ({ value: t, label: t || '（無球隊）' }))
const TYPE_OPTIONS = [{ value: 'batter', label: '打者' }, { value: 'pitcher', label: '投手' }]
const IDENTITY_OPTIONS = [{ value: 'local', label: '本土' }, { value: 'foreigner', label: '外籍' }]
const TD = 'px-6 py-4 whitespace-nowrap text-sm'

// ── 表頭點擊排序：每一欄都能排（空值一律排最後）──
const DEFAULT_SORT = { key: 'add_date', dir: 'desc' }
const SORT_LABEL = { name: '球員姓名', team: '球隊', original_name: '別名', english_last_name: '英文姓', type: '類型', identity: '身分', available: '狀態', registration: '季初登錄', major: '開季一軍', add_date: '加入日期' }
const FIRST_DIR = { add_date: 'desc' } // 日期第一次點先看最新的；其他欄位先升冪
let collator
try { collator = new Intl.Collator('zh-Hant-TW-u-co-zhuyin', { numeric: true, sensitivity: 'base' }) } catch { collator = new Intl.Collator('zh-Hant', { numeric: true }) }
const TEAM_ORDER = ['統一獅', '中信兄弟', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹']
// 取出某一欄用來排序的值：null＝沒有值（排最後）；數字或字串
function sortValue(player, key, registered, major) {
  switch (key) {
    case 'name': return player.name || null
    case 'team': return player.team ? (TEAM_ORDER.indexOf(player.team) === -1 ? 99 : TEAM_ORDER.indexOf(player.team)) : null
    case 'original_name': return player.original_name || null
    case 'english_last_name': return player.english_last_name || null
    case 'type': return player.batter_or_pitcher === 'batter' ? 0 : player.batter_or_pitcher === 'pitcher' ? 1 : null
    case 'identity': return player.identity === 'local' ? 0 : player.identity === 'foreigner' ? 1 : null
    case 'available': return player.available === true ? 0 : player.available === false ? 1 : null
    case 'registration': return registered.has(player.player_id) ? 0 : 1
    case 'major': return major.has(player.player_id) ? 0 : 1
    case 'add_date': return player.add_date || null
    default: return null
  }
}
const compareValues = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b)))

// 刪除球員時，會一起刪掉的資料（資料表 → 白話名稱）；沒列到的就直接顯示資料表名稱
const DELETE_IMPACT_LABEL = {
  batting_stats_2025: '2025 打擊數據', pitching_stats_2025: '2025 投球數據',
  batting_stats: '2026 起打擊數據', pitching_stats: '2026 起投球數據',
  draft_picks: '聯盟選秀紀錄', draft_queues: '選秀排隊清單', draft_roster_assignments: '選秀陣容配置',
  league_player_ownership: '聯盟球員持有紀錄', league_roster_positions: '聯盟每日陣容紀錄',
  starting_lineup: '先發打序', starting_pitcher: '先發投手', stats_verify_log: '數據核對紀錄',
  transactions: '交易紀錄', waiver_claims: 'Waiver 申請', player_team_history: '轉隊紀錄',
  real_life_player_status: '真實球員狀態', real_life_transactions: '中職升降登錄紀錄',
  season_start_major: '開季一軍名單', season_start_registration: '季初登錄名單', watched_players: '關注清單',
}

export default function PlayerManagePage() {
  const router = useRouter()
  const { askConfirm, askChoice, askSelect, showNotice, showToast, dialogs } = useDialogs()
  const [transferPlayer, setTransferPlayer] = useState(null) // 轉隊視窗（看轉隊狀況、登錄、撤銷）
  const [loading, setLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [players, setPlayers] = useState([])
  const [allPlayers, setAllPlayers] = useState([]) // 儲存所有球員資料
  const [search, setSearch] = useState('')
  const [teamFilter, setTeamFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [identityFilter, setIdentityFilter] = useState('')
  const [availableFilter, setAvailableFilter] = useState('')
  const [registrationFilter, setRegistrationFilter] = useState('')
  const [majorFilter, setMajorFilter] = useState('')
  const [sort, setSort] = useState(DEFAULT_SORT) // { key, dir }：點表頭排序
  const [registeredPlayerIds, setRegisteredPlayerIds] = useState(new Set())
  const [majorPlayerIds, setMajorPlayerIds] = useState(new Set())
  const [showModal, setShowModal] = useState(false)
  const [editingPlayer, setEditingPlayer] = useState(null)
  const [formData, setFormData] = useState({
    name: '',
    team: '',
    original_name: '',
    english_last_name: '',
    batter_or_pitcher: 'batter',
    identity: 'local',
    available: true
  })

  useEffect(() => {
    checkAdminStatus()
  }, [])

  // 只在初始載入時請求 API
  useEffect(() => {
    if (isAdmin) {
      fetchAllPlayers()
      fetchRegistrations()
      fetchMajors()
    }
  }, [isAdmin])

  // 在前端進行篩選和排序
  useEffect(() => {
    filterAndSortPlayers()
  }, [allPlayers, search, teamFilter, typeFilter, identityFilter, availableFilter, registrationFilter, majorFilter, sort, registeredPlayerIds, majorPlayerIds])

  const checkAdminStatus = async () => {
    try {
      const data = await getUsernameInfo()

      if (!(data?.is_admin ?? data?.isAdmin)) {
        showNotice('你沒有管理員權限', { title: '無法進入', onClose: () => router.push('/home') })
        return
      }

      setIsAdmin(true)
    } catch (err) {
      console.error('Failed to check admin status:', err)
      showNotice('無法確認權限', { title: '無法進入', onClose: () => router.push('/home') })
    } finally {
      setLoading(false)
    }
  }

  const fetchAllPlayers = async () => {
    try {
      setLoading(true)
      // 不帶任何篩選參數，載入所有球員
      const res = await fetch('/api/admin/players')
      const data = await res.json()

      if (data.players) {
        setAllPlayers(data.players)
      }
    } catch (err) {
      console.error('Failed to fetch players:', err)
    } finally {
      setLoading(false)
    }
  }

  const saveInline = async (player, field, value) => {
    try {
      const res = await fetch('/api/admin/players', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ player_id: player.player_id, [field]: value })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return { error: data.error || '更新失敗' }
      setAllPlayers((prev) => prev.map((p) => (p.player_id === player.player_id ? { ...p, ...data.player } : p)))
      if (field === 'english_last_name') invalidatePlayerEnglishNames()
      return {}
    } catch {
      return { error: '更新失敗，請稍後再試' }
    }
  }

  const fetchRegistrations = async () => {
    try {
      const res = await fetch('/api/admin/season-registration')
      const data = await res.json()
      if (data.playerIds) {
        setRegisteredPlayerIds(new Set(data.playerIds))
      }
    } catch (err) {
      console.error('Failed to fetch registrations:', err)
    }
  }

  const fetchMajors = async () => {
    try {
      const res = await fetch('/api/admin/season-major')
      const data = await res.json()
      if (data.playerIds) {
        setMajorPlayerIds(new Set(data.playerIds))
      }
    } catch (err) {
      console.error('Failed to fetch majors:', err)
    }
  }

  const filterAndSortPlayers = () => {
    let filtered = [...allPlayers]

    // 搜尋篩選
    if (search) {
      const searchLower = search.toLowerCase()
      filtered = filtered.filter(player =>
        player.name?.toLowerCase().includes(searchLower) ||
        player.original_name?.toLowerCase().includes(searchLower) ||
        player.english_last_name?.toLowerCase().includes(searchLower) ||
        player.team?.toLowerCase().includes(searchLower)
      )
    }

    // 隊伍篩選
    if (teamFilter) {
      filtered = filtered.filter(player => teamFilter === 'FA' ? !player.team : player.team === teamFilter)
    }

    // 類型篩選 (batter/pitcher)
    if (typeFilter) {
      filtered = filtered.filter(player => player.batter_or_pitcher === typeFilter)
    }

    // 身份篩選 (local/foreigner)
    if (identityFilter) {
      filtered = filtered.filter(player => player.identity === identityFilter)
    }

    // Available 篩選
    if (availableFilter) {
      const isAvailable = availableFilter === 'true'
      filtered = filtered.filter(player => player.available === isAvailable)
    }

    // 季初登錄篩選
    if (registrationFilter) {
      const isRegistered = registrationFilter === 'true'
      filtered = filtered.filter(player =>
        isRegistered ? registeredPlayerIds.has(player.player_id) : !registeredPlayerIds.has(player.player_id)
      )
    }

    // 開季一軍篩選
    if (majorFilter) {
      const isMajor = majorFilter === 'true'
      filtered = filtered.filter(player =>
        isMajor ? majorPlayerIds.has(player.player_id) : !majorPlayerIds.has(player.player_id)
      )
    }

    // 排序
    const sign = sort.dir === 'asc' ? 1 : -1
    filtered.sort((a, b) => {
      const va = sortValue(a, sort.key, registeredPlayerIds, majorPlayerIds)
      const vb = sortValue(b, sort.key, registeredPlayerIds, majorPlayerIds)
      if (va === null && vb !== null) return 1 // 沒有值的一律排最後，不管升冪或降冪
      if (vb === null && va !== null) return -1
      const c = va === null ? 0 : compareValues(va, vb) * sign
      return c || collator.compare(a.name || '', b.name || '') // 同值時依姓名排，順序才穩定
    })

    setPlayers(filtered)
  }

  const toggleSort = (key) => setSort((cur) => {
    if (cur.key !== key) return { key, dir: FIRST_DIR[key] || 'asc' }
    const first = FIRST_DIR[key] || 'asc'
    if (cur.dir === first) return { key, dir: first === 'asc' ? 'desc' : 'asc' }
    return DEFAULT_SORT // 第三次點：回到預設（加入日期，新到舊）
  })

  const handleOpenModal = (player = null) => {
    if (player) {
      setEditingPlayer(player)
      setFormData({
        name: player.name || '',
        team: player.team || '',
        original_name: player.original_name || '',
        english_last_name: player.english_last_name || '',
        batter_or_pitcher: player.batter_or_pitcher || 'batter',
        identity: player.identity || 'local',
        available: player.available !== undefined ? player.available : true
      })
    } else {
      setEditingPlayer(null)
      setFormData({
        name: '',
        team: '',
        original_name: '',
        english_last_name: '',
        batter_or_pitcher: 'batter',
        identity: 'local',
        available: true
      })
    }
    setShowModal(true)
  }

  const handleCloseModal = () => {
    setShowModal(false)
    setEditingPlayer(null)
    setFormData({
      name: '',
      team: '',
      original_name: '',
      english_last_name: '',
      batter_or_pitcher: 'batter',
      identity: 'local',
      available: true
    })
  }

  const suggestedEnglishLastName = suggestEnglishLastName(formData.original_name)
  const englishLastNameProblem = englishLastNameError(cleanEnglishLastName(formData.english_last_name))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (englishLastNameProblem) { showNotice(englishLastNameProblem, { title: '英文姓格式不對' }); return }

    try {
      if (editingPlayer) {
        // 更新球员
        const res = await fetch('/api/admin/players', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            player_id: editingPlayer.player_id,
            ...formData
          })
        })

        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || '更新失敗')
        }

        showToast('更新成功')
      } else {
        // Add new player
        const res = await fetch('/api/admin/players', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        })

        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || '新增失敗')
        }

        showToast('新增成功')
      }

      invalidatePlayerEnglishNames()
      handleCloseModal()
      fetchAllPlayers()
    } catch (err) {
      showNotice(errMsg(err), { title: editingPlayer ? '更新失敗' : '新增失敗' })
    }
  }

  const handleDelete = async (playerId, playerName) => {
    try {
      // 先查這個球員在其他地方還有哪些資料，讓人確認「會一起刪掉什麼」
      const pre = await fetch(`/api/admin/players?player_id=${playerId}&preview=1`, { method: 'DELETE' })
      const preData = await pre.json().catch(() => ({}))
      if (!pre.ok) throw new Error(preData.error || '無法確認刪除的影響')
      const impact = preData.impact || []
      const items = impact.map((i) => ({ label: DELETE_IMPACT_LABEL[i.table_name] || i.table_name, count: i.row_count }))
      const ok = await askConfirm({
        title: `刪除球員「${playerName}」`,
        message: items.length === 0 ? `確定要刪除球員「${playerName}」嗎？` : `確定要刪除球員「${playerName}」嗎？這位球員在其他地方還有以下資料：`,
        items,
        warning: items.length === 0 ? null : '以上資料會跟著球員一起永久刪除，無法復原。',
        confirmLabel: '刪除',
        danger: true,
      })
      if (!ok) return

      const res = await fetch(`/api/admin/players?player_id=${playerId}`, {
        method: 'DELETE'
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || '刪除失敗')
      }

      showToast('刪除成功')
      fetchAllPlayers()
    } catch (err) {
      showNotice(errMsg(err), { title: '刪除失敗' })
    }
  }

  // 球隊不能直接改：先問是「更改初始球隊」（更正一開始登錄錯的）還是「轉隊」（有生效日）
  const changeTeam = async (player) => {
    const choice = await askChoice({
      title: `更改 ${player.name} 的球隊`,
      message: `目前球隊：${player.team || '（無球隊）'}。請先選擇要做哪一種：`,
      options: [
        { value: 'transfer', label: '轉隊', description: '球員真的換了球隊。指定生效日，從生效日起每日數據、陣容、賽程都依新球隊顯示，之前的仍是原球隊。' },
        { value: 'initial', label: '更改初始球隊', description: '一開始登錄錯球隊的更正。不是轉隊，不會留下轉隊紀錄，整段期間都當作是新選的球隊。' },
      ],
    })
    if (choice === 'transfer') return setTransferPlayer(player)
    if (choice === 'initial') return editInitialTeam(player)
  }

  // 更正「初始球隊」（一開始登錄錯的球隊；不是轉隊）
  const editInitialTeam = async (player) => {
    try {
      const res = await fetch(`/api/admin/players/transfer?player_id=${player.player_id}`)
      const info = await res.json()
      if (!res.ok || !info.success) throw new Error(info.error || '讀取轉隊紀錄失敗')
      const initial = info.history[0]?.team || player.team || ''
      const moved = info.history.length > 1
      const team = await askSelect({
        title: '更改初始球隊',
        message: moved
          ? `${player.name} 轉過隊，初始球隊是「${initial}」。這裡只會更正最早那一段，目前球隊與轉隊日期都不變。`
          : `${player.name} 目前球隊（也是初始球隊）：${initial || '（無球隊）'}。`,
        options: TEAM_OPTIONS.filter((t) => t.value && t.value !== initial),
        placeholder: '選擇正確的球隊',
        confirmLabel: '更改初始球隊',
        warning: '這是更正登錄錯誤，不是轉隊。如果球員是真的換了球隊，請改選「轉隊」。',
      })
      if (!team) return
      const put = await fetch('/api/admin/players/transfer', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ player_id: player.player_id, initial_team: team }) })
      const data = await put.json()
      if (!put.ok || !data.success) throw new Error(data.error || '更改失敗')
      showToast('已更改初始球隊')
      fetchAllPlayers()
    } catch (err) {
      showNotice(errMsg(err), { title: '更改初始球隊失敗' })
    }
  }

  const pendingText = (player) => (player.pending_transfers || []).map((t) => `→ ${t.team}（${t.start_date.slice(5).replace('-', '/')} 起）`).join(' ')

  const toggleAvailable = async (player) => {
    try {
      const res = await fetch('/api/admin/players', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          player_id: player.player_id,
          available: !player.available
        })
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || '更新失敗')
      }

      fetchAllPlayers()
    } catch (err) {
      showNotice(errMsg(err), { title: '更新狀態失敗' })
    }
  }

  const toggleRegistration = async (player) => {
    const isCurrentlyRegistered = registeredPlayerIds.has(player.player_id)
    try {
      if (isCurrentlyRegistered) {
        // 如果目前是一軍，先移除一軍
        if (majorPlayerIds.has(player.player_id)) {
          const majorRes = await fetch(`/api/admin/season-major?player_id=${player.player_id}`, {
            method: 'DELETE'
          })
          if (!majorRes.ok) {
            const data = await majorRes.json()
            throw new Error(data.error || '取消一軍身分失敗')
          }
        }
        // DELETE registration
        const res = await fetch(`/api/admin/season-registration?player_id=${player.player_id}`, {
          method: 'DELETE'
        })
        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || '取消登錄失敗')
        }
      } else {
        // POST
        const res = await fetch('/api/admin/season-registration', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ player_id: player.player_id })
        })
        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || '登錄失敗')
        }
      }
      // Refresh both states
      fetchRegistrations()
      fetchMajors()
    } catch (err) {
      showNotice(errMsg(err), { title: '更新季初登錄失敗' })
    }
  }

  const toggleMajor = async (player) => {
    // 前端驗證：未登錄不能設定一軍
    if (!registeredPlayerIds.has(player.player_id)) {
      showNotice('該球員尚未季初登錄，無法設定開季一軍。請先把他登錄為季初登錄。', { title: '還不能設定一軍', tone: 'info' })
      return
    }
    const isCurrentlyMajor = majorPlayerIds.has(player.player_id)
    try {
      if (isCurrentlyMajor) {
        const res = await fetch(`/api/admin/season-major?player_id=${player.player_id}`, {
          method: 'DELETE'
        })
        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || '移除一軍失敗')
        }
      } else {
        const res = await fetch('/api/admin/season-major', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ player_id: player.player_id })
        })
        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || '設定一軍失敗')
        }
      }
      fetchMajors()
    } catch (err) {
      showNotice(errMsg(err), { title: '更新開季一軍失敗' })
    }
  }

  // 只有第一次載入才整頁顯示「載入中」；之後重新整理清單是在原地更新，不會把畫面（和提示視窗）換掉
  if (loading && allPlayers.length === 0) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-xl">載入中…</div>
      </div>
    )
  }

  if (!isAdmin) {
    return dialogs // 沒有管理員權限：只留「無法進入」的提示視窗，按下後導回首頁
  }

  const sortTh = (label, key, sticky = false) => {
    const active = sort.key === key
    return (
      <th key={key} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-6 py-3 whitespace-nowrap text-left text-xs font-medium uppercase tracking-wider ${sticky ? 'sticky left-0 z-20 bg-slate-50 dark:bg-slate-800' : ''}`}>
        <button type="button" onClick={() => toggleSort(key)} data-testid={`sort-${key}`} data-active={active ? sort.dir : ''} title={`點一下依「${label}」排序`}
          className={`inline-flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-cyan-600 dark:hover:text-cyan-300 ${active ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-500 dark:text-slate-400'}`}>
          {label}
          <span aria-hidden className={active ? '' : 'opacity-40'}>{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
        </button>
      </th>
    )
  }

  return (
    <div className="py-4 sm:py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 sm:mb-8 sm:items-center">
          <div>
            <button
              onClick={() => router.push('/admin')}
              className="text-cyan-600 dark:text-cyan-300 hover:text-cyan-800 dark:hover:text-cyan-300 mb-2 flex items-center"
            >
              <svg className="w-5 h-5 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              返回後台
            </button>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white sm:text-3xl">球員管理</h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 sm:mt-2 sm:text-base">管理所有球員資料</p>
          </div>
          <button
            onClick={() => handleOpenModal()}
            className="px-4 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-500 flex items-center dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
          >
            <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            新增球員
          </button>
        </div>

        {/* Filters */}
        <div className="bg-white/90 dark:bg-slate-900/70 rounded-lg shadow-md p-3 mb-4 sm:p-4 sm:mb-6">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
            <div className="col-span-2 lg:col-span-1">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">搜尋</label>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜尋球員姓名、別名或英文姓"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">球隊</label>
              <Dropdown
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="統一獅">統一獅</option>
                <option value="中信兄弟">中信兄弟</option>
                <option value="樂天桃猿">樂天桃猿</option>
                <option value="富邦悍將">富邦悍將</option>
                <option value="味全龍">味全龍</option>
                <option value="台鋼雄鷹">台鋼雄鷹</option>
                <option value="FA">自由球員（無球隊）</option>
              </Dropdown>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">類型</label>
              <Dropdown
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="batter">打者</option>
                <option value="pitcher">投手</option>
              </Dropdown>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">身分</label>
              <Dropdown
                value={identityFilter}
                onChange={(e) => setIdentityFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="local">本土</option>
                <option value="foreigner">外籍</option>
              </Dropdown>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">狀態</label>
              <Dropdown
                value={availableFilter}
                onChange={(e) => setAvailableFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="true">可用</option>
                <option value="false">不可用</option>
              </Dropdown>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">季初登錄</label>
              <Dropdown
                value={registrationFilter}
                onChange={(e) => setRegistrationFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="true">已登錄</option>
                <option value="false">未登錄</option>
              </Dropdown>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">開季一軍</label>
              <Dropdown
                value={majorFilter}
                onChange={(e) => setMajorFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="true">一軍</option>
                <option value="false">非一軍</option>
              </Dropdown>
            </div>
            <div className="col-span-2 lg:col-span-1">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">排序</label>
              <div data-testid="sort-current" className="flex items-center gap-2">
                <Dropdown data-testid="sort-select" value={sort.key} onChange={(e) => setSort({ key: e.target.value, dir: FIRST_DIR[e.target.value] || 'asc' })}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:ring-2 focus:ring-cyan-500/60 dark:border-slate-700 dark:bg-slate-800/60 dark:text-white">
                  {Object.entries(SORT_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </Dropdown>
                <button type="button" data-testid="sort-dir" onClick={() => setSort((cur) => ({ ...cur, dir: cur.dir === 'asc' ? 'desc' : 'asc' }))}
                  className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:bg-white/5">
                  {sort.dir === 'asc' ? '▲ 小到大' : '▼ 大到小'}
                </button>
                {(sort.key !== DEFAULT_SORT.key || sort.dir !== DEFAULT_SORT.dir) && (
                  <button type="button" data-testid="sort-reset" onClick={() => setSort(DEFAULT_SORT)} className="whitespace-nowrap rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-white/5">預設</button>
                )}
              </div>
              <p className="mt-1 hidden text-xs text-slate-500 dark:text-slate-400 lg:block">電腦版也可以直接點表格的欄位標題排序；再點一次反向，第三次回到預設。</p>
            </div>
          </div>
        </div>

        {/* 手機／平板：卡片清單（電腦版的表格在下面，≥1024px 才顯示） */}
        <div data-testid="player-cards" className="lg:hidden">
          <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">共 {players.length} 位球員。要修改資料請按卡片上的「編輯」（點兩下直接修改只有電腦版）。</p>
          {players.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white/90 p-8 text-center text-slate-500 dark:border-white/10 dark:bg-slate-900/70 dark:text-slate-400">找不到球員</div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {players.map((player) => {
                const registered = registeredPlayerIds.has(player.player_id)
                const major = majorPlayerIds.has(player.player_id)
                const sub = [player.team || '自由球員', player.english_last_name ? player.english_last_name.toUpperCase() : null, player.original_name].filter(Boolean).join('・')
                const pending = pendingText(player)
                return (
                  <div key={player.player_id} data-testid="player-card" className="rounded-xl border border-slate-200 bg-white/90 p-4 shadow-sm dark:border-white/10 dark:bg-slate-900/70">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p data-testid="card-name" className="truncate text-base font-bold text-slate-900 dark:text-white">{player.name}</p>
                        <p className="mt-0.5 break-words text-xs text-slate-500 dark:text-slate-400">{sub}</p>
                        {pending && <p data-testid="card-pending-transfer" className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">{pending}</p>}
                      </div>
                      <span className="shrink-0 text-xs text-slate-400 dark:text-slate-500">{player.add_date}</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <span className={`rounded-full px-2.5 py-1 ${player.batter_or_pitcher === 'batter' ? 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300' : 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300'}`}>{player.batter_or_pitcher === 'batter' ? '打者' : '投手'}</span>
                      <span className={`rounded-full px-2.5 py-1 ${player.identity === 'local' ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300' : 'bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300'}`}>{player.identity === 'local' ? '本土' : '外籍'}</span>
                      <button type="button" data-testid="card-available" onClick={() => toggleAvailable(player)} className={`min-h-[32px] rounded-full px-3 py-1 ${player.available ? 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300' : 'bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300'}`}>{player.available ? '可用' : '不可用'}</button>
                      <button type="button" data-testid="card-registration" onClick={() => toggleRegistration(player)} className={`min-h-[32px] rounded-full px-3 py-1 ${registered ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/15 dark:text-yellow-300' : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'}`}>{registered ? '已登錄' : '未登錄'}</button>
                      <button type="button" data-testid="card-major" disabled={!registered} onClick={() => toggleMajor(player)} className={`min-h-[32px] rounded-full px-3 py-1 ${!registered ? 'cursor-not-allowed bg-slate-50 text-gray-300 dark:bg-white/5' : major ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300' : 'bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400'}`}>{major ? '一軍' : '非一軍'}</button>
                    </div>
                    <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3 dark:border-white/10">
                      <button type="button" data-testid="card-transfer" onClick={() => setTransferPlayer(player)} className="flex-1 rounded-lg border border-slate-300 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10">轉隊</button>
                      <button type="button" data-testid="card-edit" onClick={() => handleOpenModal(player)} className="flex-1 rounded-lg border border-cyan-600/30 py-2 text-sm font-medium text-cyan-700 hover:bg-cyan-50 dark:border-cyan-400/30 dark:text-cyan-300 dark:hover:bg-cyan-500/10">編輯</button>
                      <button type="button" data-testid="card-delete" onClick={() => handleDelete(player.player_id, player.name)} className="flex-1 rounded-lg border border-red-500/30 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-400/30 dark:text-red-300 dark:hover:bg-red-500/10">刪除</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* 電腦版：表格（<1024px 隱藏，改看上面的卡片） */}
        <div className="hidden overflow-hidden rounded-lg bg-white/90 shadow-md dark:bg-slate-900/70 lg:block">
          <p data-testid="inline-hint" className="px-6 pt-3 text-xs text-slate-500 dark:text-slate-400">
            💡 在表格上<b>點兩下</b>「姓名、別名、英文姓、類型、身分」就能直接修改（Enter 儲存、Esc 取消）；<b>球隊不能直接改</b>，點兩下球隊會先問「轉隊」或「更改初始球隊」；狀態、季初登錄、開季一軍直接點一下切換；要改更多欄位請按右邊的「編輯」。
          </p>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 dark:divide-white/5">
              <thead className="bg-slate-50 dark:bg-white/5">
                <tr>
                  {sortTh('球員姓名', 'name', true)}
                  {sortTh('球隊', 'team')}
                  {sortTh('別名', 'original_name')}
                  {sortTh('英文姓', 'english_last_name')}
                  {sortTh('類型', 'type')}
                  {sortTh('身分', 'identity')}
                  {sortTh('狀態', 'available')}
                  {sortTh('季初登錄', 'registration')}
                  {sortTh('開季一軍', 'major')}
                  {sortTh('加入日期', 'add_date')}
                  <th className="px-6 py-3 text-right text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">操作</th>
                </tr>
              </thead>
              <tbody className="bg-white/90 dark:bg-slate-900/70 divide-y divide-slate-100 dark:divide-white/5">
                {players.length === 0 ? (
                  <tr>
                    <td colSpan="11" className="px-6 py-8 text-center text-slate-500 dark:text-slate-400">
                      找不到球員
                    </td>
                  </tr>
                ) : (
                  players.map((player) => (
                    <tr key={player.player_id} className="group hover:bg-slate-50 dark:hover:bg-white/5">
                      <EditableCell testid="cell-name" className={`${TD} sticky left-0 z-10 bg-white font-medium text-slate-900 group-hover:bg-slate-50 dark:bg-slate-900 dark:text-white dark:group-hover:bg-slate-800`} value={player.name} display={player.name}
                        title="點兩下直接修改（改名時，如果原本沒有別名，舊姓名會留成別名）"
                        validate={(v) => (v ? null : '球員姓名不能空白')}
                        onSave={(v) => saveInline(player, 'name', v)} />
                      <td data-testid="cell-team" className={`${TD} text-slate-500 dark:text-slate-400`} onDoubleClick={() => changeTeam(player)} title="點兩下更改球隊（會先問是「轉隊」還是「更改初始球隊」）">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>{player.team || '自由球員'}</span>
                          {player.pending_transfers?.length > 0 && <span data-testid="pending-transfer" className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">{pendingText(player)}</span>}
                          <button type="button" data-testid="open-transfer" onClick={() => setTransferPlayer(player)} className="rounded-md border border-slate-300 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:text-slate-300 dark:hover:bg-white/10">轉隊紀錄</button>
                        </div>
                      </td>
                      <EditableCell testid="cell-original-name" className="px-6 py-4 text-sm text-slate-500 dark:text-slate-400" value={player.original_name || ''} display={player.original_name || '-'}
                        placeholder="沒有別名就留空"
                        onSave={(v) => saveInline(player, 'original_name', v)} />
                      <EditableCell testid="english-last-name-cell" className={`${TD} font-semibold text-slate-700 dark:text-slate-200`} value={player.english_last_name || ''}
                        display={player.english_last_name ? player.english_last_name.toUpperCase() : <span className="font-normal text-slate-400 dark:text-slate-500">-</span>}
                        placeholder="例如 Macuare"
                        validate={(v) => englishLastNameError(cleanEnglishLastName(v))}
                        onSave={(v) => saveInline(player, 'english_last_name', v)} />
                      <EditableCell testid="cell-type" type="select" options={TYPE_OPTIONS} className={`${TD} text-slate-500 dark:text-slate-400`} value={player.batter_or_pitcher || 'batter'}
                        display={
                          <span className={`px-2 py-1 rounded-full text-xs ${player.batter_or_pitcher === 'batter'
                            ? 'bg-green-100 dark:bg-green-500/15 text-green-800 dark:text-green-300'
                            : 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                            }`}>
                            {player.batter_or_pitcher === 'batter' ? '打者' : '投手'}
                          </span>}
                        onSave={(v) => saveInline(player, 'batter_or_pitcher', v)} />
                      <EditableCell testid="cell-identity" type="select" options={IDENTITY_OPTIONS} className={`${TD} text-slate-500 dark:text-slate-400`} value={player.identity || 'local'}
                        display={
                          <span className={`px-2 py-1 rounded-full text-xs ${player.identity === 'local'
                            ? 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                            : 'bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300'
                            }`}>
                            {player.identity === 'local' ? '本土' : '外籍'}
                          </span>}
                        onSave={(v) => saveInline(player, 'identity', v)} />
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <button
                          onClick={() => toggleAvailable(player)}
                          className={`px-2 py-1 rounded-full text-xs ${player.available
                            ? 'bg-green-100 dark:bg-green-500/15 text-green-800 dark:text-green-300'
                            : 'bg-red-100 dark:bg-red-500/15 text-red-800 dark:text-red-300'
                            }`}
                        >
                          {player.available ? '可用' : '不可用'}
                        </button>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <button
                          onClick={() => toggleRegistration(player)}
                          className={`px-2 py-1 rounded-full text-xs ${registeredPlayerIds.has(player.player_id)
                            ? 'bg-yellow-100 dark:bg-yellow-500/15 text-yellow-800 dark:text-yellow-300'
                            : 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-400'
                            }`}
                        >
                          {registeredPlayerIds.has(player.player_id) ? '已登錄' : '未登錄'}
                        </button>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        <button
                          onClick={() => toggleMajor(player)}
                          disabled={!registeredPlayerIds.has(player.player_id)}
                          className={`px-2 py-1 rounded-full text-xs ${!registeredPlayerIds.has(player.player_id)
                            ? 'bg-slate-50 dark:bg-white/5 text-gray-300 cursor-not-allowed'
                            : majorPlayerIds.has(player.player_id)
                              ? 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                              : 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-400'
                            }`}
                        >
                          {majorPlayerIds.has(player.player_id) ? '一軍' : '非一軍'}
                        </button>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-400">
                        {player.add_date}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                        <button
                          onClick={() => handleOpenModal(player)}
                          className="text-cyan-600 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-300 mr-4"
                        >
                          編輯
                        </button>
                        <button
                          onClick={() => handleDelete(player.player_id, player.name)}
                          className="text-red-600 dark:text-red-300 hover:text-red-900 dark:hover:text-red-300"
                        >
                          刪除
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 dark:bg-slate-900 sm:rounded-lg sm:p-8">
            <h2 className="text-xl font-bold mb-4 sm:text-2xl sm:mb-6">
              {editingPlayer ? '編輯球員' : '新增球員'}
            </h2>
            <form onSubmit={handleSubmit}>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    球員姓名 <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{editingPlayer ? '球隊' : '球隊（初始球隊）'}</label>
                  {editingPlayer && (
                    <p className="mb-1 text-xs text-slate-500 dark:text-slate-400">
                      已建立的球員不能在這裡直接改球隊。
                      <button type="button" data-testid="form-change-team" onClick={() => changeTeam(editingPlayer)} className="ml-1 font-semibold text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-300">更改球隊…（轉隊／更改初始球隊）</button>
                    </p>
                  )}
                  <Dropdown
                    value={formData.team}
                    disabled={!!editingPlayer}
                    onChange={(e) => setFormData({ ...formData, team: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white disabled:opacity-60"
                  >
                    <option value="">選擇球隊</option>
                    <option value="統一獅">統一獅</option>
                    <option value="中信兄弟">中信兄弟</option>
                    <option value="樂天桃猿">樂天桃猿</option>
                    <option value="富邦悍將">富邦悍將</option>
                    <option value="味全龍">味全龍</option>
                    <option value="台鋼雄鷹">台鋼雄鷹</option>
                  </Dropdown>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    別名（多個用逗號分隔）
                  </label>
                  <input
                    type="text"
                    value={formData.original_name}
                    onChange={(e) => setFormData({ ...formData, original_name: e.target.value })}
                    placeholder="例如：陳傑憲,Hsien"
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    多個別名請用逗號分隔。沒有別名（或別名和球員姓名一樣）就留空；改名時如果別名留空，系統會把舊姓名留成別名。
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    英文姓（頭像顯示用）
                  </label>
                  <input
                    type="text"
                    data-testid="english-last-name-input"
                    value={formData.english_last_name}
                    onChange={(e) => setFormData({ ...formData, english_last_name: e.target.value })}
                    maxLength={30}
                    placeholder="例如：Macuare、O'Loughlin、Namoh · Iyang"
                    className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white ${englishLastNameProblem ? 'border-red-400' : 'border-slate-300 dark:border-slate-700'}`}
                  />
                  {englishLastNameProblem && <p data-testid="english-last-name-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{englishLastNameProblem}</p>}
                  {suggestedEnglishLastName && !formData.english_last_name.trim() && (
                    <button type="button" data-testid="english-last-name-suggest" onClick={() => setFormData({ ...formData, english_last_name: suggestedEnglishLastName })} className="mt-1 text-xs font-bold text-cyan-600 underline dark:text-cyan-400">
                      套用建議：{suggestedEnglishLastName}（從別名推測）
                    </button>
                  )}
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    只填姓氏。頭像會像球衣背面：上面是英文姓（自動轉大寫）、下面是球隊簡稱。沒填的話，頭像先顯示中文姓名。
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    類型 <span className="text-red-500">*</span>
                  </label>
                  <Dropdown
                    required
                    value={formData.batter_or_pitcher}
                    onChange={(e) => setFormData({ ...formData, batter_or_pitcher: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="batter">打者</option>
                    <option value="pitcher">投手</option>
                  </Dropdown>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    身分 <span className="text-red-500">*</span>
                  </label>
                  <Dropdown
                    required
                    value={formData.identity}
                    onChange={(e) => setFormData({ ...formData, identity: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="local">本土</option>
                    <option value="foreigner">外籍</option>
                  </Dropdown>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    狀態 <span className="text-red-500">*</span>
                  </label>
                  <Dropdown
                    required
                    value={formData.available}
                    onChange={(e) => setFormData({ ...formData, available: e.target.value === 'true' })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="true">可用</option>
                    <option value="false">不可用</option>
                  </Dropdown>
                </div>
              </div>

              <div className="mt-6 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="px-4 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-cyan-600 text-white rounded-lg hover:bg-cyan-500 dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
                >
                  {editingPlayer ? '更新' : '新增'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {transferPlayer && (
        <TransferModal player={transferPlayer} onClose={() => setTransferPlayer(null)} onChanged={fetchAllPlayers}
          onEditInitial={() => editInitialTeam(transferPlayer)} showNotice={showNotice} askConfirm={askConfirm} showToast={showToast} />
      )}
      {dialogs}
    </div>
  )
}
