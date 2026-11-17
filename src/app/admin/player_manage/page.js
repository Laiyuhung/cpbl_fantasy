'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

export default function PlayerManagePage() {
  const router = useRouter()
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
  const [sortBy, setSortBy] = useState('add_date')
  const [registeredPlayerIds, setRegisteredPlayerIds] = useState(new Set())
  const [majorPlayerIds, setMajorPlayerIds] = useState(new Set())
  const [showModal, setShowModal] = useState(false)
  const [editingPlayer, setEditingPlayer] = useState(null)
  const [formData, setFormData] = useState({
    name: '',
    team: '',
    original_name: '',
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
  }, [allPlayers, search, teamFilter, typeFilter, identityFilter, availableFilter, registrationFilter, majorFilter, sortBy, registeredPlayerIds, majorPlayerIds])

  const checkAdminStatus = async () => {
    try {
      const res = await fetch('/api/username', { method: 'POST' })
      const data = await res.json()

      if (!(data?.is_admin ?? data?.isAdmin)) {
        alert('你沒有管理員權限')
        router.push('/home')
        return
      }

      setIsAdmin(true)
    } catch (err) {
      console.error('Failed to check admin status:', err)
      alert('無法確認權限')
      router.push('/home')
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
        player.team?.toLowerCase().includes(searchLower)
      )
    }

    // 隊伍篩選
    if (teamFilter) {
      filtered = filtered.filter(player => player.team === teamFilter)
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
    filtered.sort((a, b) => {
      if (sortBy === 'add_date') {
        return new Date(b.add_date) - new Date(a.add_date)
      } else if (sortBy === 'name') {
        return (a.name || '').localeCompare(b.name || '')
      } else if (sortBy === 'team') {
        return (a.team || '').localeCompare(b.team || '')
      }
      return 0
    })

    setPlayers(filtered)
  }

  const handleOpenModal = (player = null) => {
    if (player) {
      setEditingPlayer(player)
      setFormData({
        name: player.name || '',
        team: player.team || '',
        original_name: player.original_name || '',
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
      batter_or_pitcher: 'batter',
      identity: 'local',
      available: true
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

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

        alert('更新成功')
      } else {
        // Add new player
        const res = await fetch('/api/admin/players', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData)
        })

        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || 'Create failed')
        }

        alert('新增成功')
      }

      handleCloseModal()
      fetchAllPlayers()
    } catch (err) {
      alert(err.message)
    }
  }

  const handleDelete = async (playerId, playerName) => {
    if (!confirm(`確定要刪除球員「${playerName}」嗎？`)) {
      return
    }

    try {
      const res = await fetch(`/api/admin/players?player_id=${playerId}`, {
        method: 'DELETE'
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Delete failed')
      }

      alert('刪除成功')
      fetchAllPlayers()
    } catch (err) {
      alert(err.message)
    }
  }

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
      alert(err.message)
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
            throw new Error(data.error || 'Failed to remove major status')
          }
        }
        // DELETE registration
        const res = await fetch(`/api/admin/season-registration?player_id=${player.player_id}`, {
          method: 'DELETE'
        })
        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || 'Failed to unregister')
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
          throw new Error(data.error || 'Failed to register')
        }
      }
      // Refresh both states
      fetchRegistrations()
      fetchMajors()
    } catch (err) {
      alert(err.message)
    }
  }

  const toggleMajor = async (player) => {
    // 前端驗證：未登錄不能設定一軍
    if (!registeredPlayerIds.has(player.player_id)) {
      alert('該球員尚未季初登錄，無法設定開季一軍')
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
          throw new Error(data.error || 'Failed to remove major')
        }
      } else {
        const res = await fetch('/api/admin/season-major', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ player_id: player.player_id })
        })
        if (!res.ok) {
          const data = await res.json()
          throw new Error(data.error || 'Failed to set major')
        }
      }
      fetchMajors()
    } catch (err) {
      alert(err.message)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-xl">載入中…</div>
      </div>
    )
  }

  if (!isAdmin) {
    return null
  }

  return (
    <div className="py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="mb-8 flex items-center justify-between">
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
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">球員管理</h1>
            <p className="mt-2 text-slate-600 dark:text-slate-300">管理所有球員資料</p>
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
        <div className="bg-white/90 dark:bg-slate-900/70 rounded-lg shadow-md p-4 mb-6">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">搜尋</label>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜尋球員姓名或別名"
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">球隊</label>
              <select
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
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">類型</label>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="batter">打者</option>
                <option value="pitcher">投手</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">身分</label>
              <select
                value={identityFilter}
                onChange={(e) => setIdentityFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="local">本土</option>
                <option value="foreigner">外籍</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">狀態</label>
              <select
                value={availableFilter}
                onChange={(e) => setAvailableFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="true">可用</option>
                <option value="false">不可用</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">季初登錄</label>
              <select
                value={registrationFilter}
                onChange={(e) => setRegistrationFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="true">已登錄</option>
                <option value="false">未登錄</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">開季一軍</label>
              <select
                value={majorFilter}
                onChange={(e) => setMajorFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="">全部</option>
                <option value="true">一軍</option>
                <option value="false">非一軍</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">排序</label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
              >
                <option value="add_date">加入日期（新到舊）</option>
                <option value="add_date_asc">加入日期（舊到新）</option>
                <option value="name">姓名（A-Z）</option>
                <option value="name_desc">姓名（Z-A）</option>
                <option value="team">球隊</option>
              </select>
            </div>
          </div>
        </div>

        {/* Players Table */}
        <div className="bg-white/90 dark:bg-slate-900/70 rounded-lg shadow-md overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 dark:divide-white/5">
              <thead className="bg-slate-50 dark:bg-white/5">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">球員姓名</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">球隊</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">別名</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">類型</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">身分</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">狀態</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">季初登錄</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">開季一軍</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">加入日期</th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">操作</th>
                </tr>
              </thead>
              <tbody className="bg-white/90 dark:bg-slate-900/70 divide-y divide-slate-100 dark:divide-white/5">
                {players.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="px-6 py-8 text-center text-slate-500 dark:text-slate-400">
                      找不到球員
                    </td>
                  </tr>
                ) : (
                  players.map((player) => (
                    <tr key={player.player_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-slate-900 dark:text-white">
                        {player.name}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-400">
                        {player.team || '-'}
                      </td>
                      <td className="px-6 py-4 text-sm text-slate-500 dark:text-slate-400">
                        {player.original_name || '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-400">
                        <span className={`px-2 py-1 rounded-full text-xs ${player.batter_or_pitcher === 'batter'
                          ? 'bg-green-100 dark:bg-green-500/15 text-green-800 dark:text-green-300'
                          : 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                          }`}>
                          {player.batter_or_pitcher === 'batter' ? '打者' : '投手'}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 dark:text-slate-400">
                        <span className={`px-2 py-1 rounded-full text-xs ${player.identity === 'local'
                          ? 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300'
                          : 'bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300'
                          }`}>
                          {player.identity === 'local' ? '本土' : '外籍'}
                        </span>
                      </td>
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
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white/90 dark:bg-slate-900/70 rounded-lg p-8 max-w-md w-full mx-4">
            <h2 className="text-2xl font-bold mb-6">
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
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">球隊</label>
                  <select
                    value={formData.team}
                    onChange={(e) => setFormData({ ...formData, team: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="">選擇球隊</option>
                    <option value="統一獅">統一獅</option>
                    <option value="中信兄弟">中信兄弟</option>
                    <option value="樂天桃猿">樂天桃猿</option>
                    <option value="富邦悍將">富邦悍將</option>
                    <option value="味全龍">味全龍</option>
                    <option value="台鋼雄鷹">台鋼雄鷹</option>
                  </select>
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
                    多個別名請用逗號分隔
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    類型 <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={formData.batter_or_pitcher}
                    onChange={(e) => setFormData({ ...formData, batter_or_pitcher: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="batter">打者</option>
                    <option value="pitcher">投手</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    身分 <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={formData.identity}
                    onChange={(e) => setFormData({ ...formData, identity: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="local">本土</option>
                    <option value="foreigner">外籍</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    狀態 <span className="text-red-500">*</span>
                  </label>
                  <select
                    required
                    value={formData.available}
                    onChange={(e) => setFormData({ ...formData, available: e.target.value === 'true' })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
                  >
                    <option value="true">可用</option>
                    <option value="false">不可用</option>
                  </select>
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
    </div>
  )
}
