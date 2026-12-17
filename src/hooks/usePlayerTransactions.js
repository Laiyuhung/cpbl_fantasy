'use client'

// 球員「加入／Waiver 申請／放棄／加入並放棄」的共用流程（聯盟首頁與球員頁共用，行為完全相同）：
//   檢查本週 Add 上限 → 一軍球員佔 NA 格擋下 → 名單／先發／洋將上限檢查（超過就強制選一位放棄）→ NA 格自動判斷 →
//   確認視窗 → 送出（FA 直接加入／Waiver 申請／Add＋Drop）→ 結果提示（全站共用的 NoticeToast）。
// 時間差衝突（兩位玩家同時搶同一位球員等）由伺服器 API 判斷並回覆，這裡把結果用中文顯示並重新整理資料。
// 用法：const { handleAddPlayer, handleDropPlayer, modals } = usePlayerTransactions({ leagueId, myManagerId, getOwnership, onChanged })
//   handleAddPlayer(player, isWaiver)／handleDropPlayer(player)；modals 放進畫面任何位置；onChanged：成功後要重新載入資料。
import { isYes } from '@/lib/shared/leagueSettings';
import { getRoster, addPlayer, dropPlayer, addDropPlayers, claimWaiver, getAcquisitions } from '@/lib/client/api/roster'
import { ApiClientError } from '@/lib/client/apiFetch'
import { newRequestId, runWithRecovery, isUnknownOutcome, UNKNOWN_OUTCOME_TEXT } from '@/lib/client/unknownOutcome'
import Dropdown from '@/components/Dropdown'
import { useState, useEffect } from 'react'
import PlayerAvatar from '@/components/PlayerAvatar'
import { getNaLimit } from '@/lib/shared/rosterSlots'
import { notify } from '@/lib/client/notice'
import { listTrades } from '@/lib/client/api/trade'
import { isWaiverClosed, WAIVER_CLOSED_TEXT } from '@/lib/shared/waiver'
import { isForeigner } from '@/lib/shared/playerStatus'

const NA_ELIGIBLE_STATUSES = new Set(['NA', 'NR', 'DR', 'MINOR', 'UNREGISTERED', 'DEREGISTERED'])
const isNaEligibleStatus = (status) => NA_ELIGIBLE_STATUSES.has(String(status || '').trim().toUpperCase())

const modalShell = 'fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm'
const modalCard = 'w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-slate-900'
const ghostBtn = 'flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10'

const getTeamAbbr = (team) => ({ '統一獅': 'UL', '富邦悍將': 'FG', '樂天桃猿': 'RM', '中信兄弟': 'B', '味全龍': 'W', '台鋼雄鷹': 'TSG' }[team] || team || 'FA')
const getTeamColor = (team) => ({
  '統一獅': 'text-orange-500 dark:text-orange-400',
  '富邦悍將': 'text-blue-600 dark:text-blue-400',
  '台鋼雄鷹': 'text-green-600 dark:text-green-400',
  '味全龍': 'text-red-600 dark:text-red-400',
  '樂天桃猿': 'text-rose-600 dark:text-rose-400',
  '中信兄弟': 'text-yellow-600 dark:text-yellow-400',
}[team] || (team ? 'text-slate-500 dark:text-slate-400' : 'text-lime-500 dark:text-lime-400'))

const getJson = async (url) => {
  const res = await fetch(url)
  return res.json()
}

export default function usePlayerTransactions({ leagueId, myManagerId, getOwnership, onChanged }) {
  // 加入
  const [showConfirmAdd, setShowConfirmAdd] = useState(false)
  const [playerToAdd, setPlayerToAdd] = useState(null)
  const [isAdding, setIsAdding] = useState(false)
  const [waiverMode, setWaiverMode] = useState(false)
  const [waiverDropPlayerId, setWaiverDropPlayerId] = useState('')
  // 放棄
  const [showConfirmDrop, setShowConfirmDrop] = useState(false)
  const [playerToDrop, setPlayerToDrop] = useState(null)
  const [isDropping, setIsDropping] = useState(false)
  // 加入並放棄
  const [showAddDropModal, setShowAddDropModal] = useState(false)
  const [pendingAddPlayer, setPendingAddPlayer] = useState(null)
  const [projectedAddSlot, setProjectedAddSlot] = useState('')
  const [dropCandidateID, setDropCandidateID] = useState(null)
  const [limitViolationMsg, setLimitViolationMsg] = useState('')
  const [violationType, setViolationType] = useState('')
  const [violationTypes, setViolationTypes] = useState([]) // 同時超標的所有項目
  const [currentRosterState, setCurrentRosterState] = useState([])
  const [naLimitState, setNaLimitState] = useState(0)
  const [allowNaToNaSlot, setAllowNaToNaSlot] = useState(false)
  const [rosterConfig, setRosterConfig] = useState({})
  const [tradeLockIds, setTradeLockIds] = useState(new Set())
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [busyCheck, setBusyCheck] = useState(false)
  const [rosterMap, setRosterMap] = useState({}) // 我的陣容（player_id → 含今天比賽時間），平常就載入好，供按鈕狀態判斷

  const fail = (title, message, ms = 5000) => notify({ type: 'error', title, message }, ms)

  const resetSlotState = () => {
    setProjectedAddSlot('')
    setCurrentRosterState([])
    setNaLimitState(0)
    setAllowNaToNaSlot(false)
  }

  // 目前（台灣今天）的陣容：含每位球員今天的比賽時間，用來判斷「比賽已開打、先發中不能放棄」
  const fetchMyRoster = async () => {
    const data = await getRoster(leagueId, myManagerId)
    return data.roster || []
  }

  const fetchTradeLocks = async () => {
    try {
      const data = await listTrades(leagueId, myManagerId)
      const ids = new Set()
      if (data.success) {
        data.trades.forEach((t) => {
          if (['pending', 'accepted'].includes(t.status)) {
            ;(t.initiator_player_ids || []).forEach((pid) => ids.add(pid))
            ;(t.recipient_player_ids || []).forEach((pid) => ids.add(pid))
          }
        })
      }
      setTradeLockIds(ids)
      return ids
    } catch (e) {
      console.error('Failed to fetch active trades for validation', e)
      return tradeLockIds
    }
  }

  // 只有「當天、先發格（非 BN／NA）、比賽已開打且沒延賽」的球員不能放棄
  const isDropLockedByGameStart = (rosterPlayer) => {
    if (!rosterPlayer || !rosterPlayer.game_info) return false
    if (['BN', 'NA'].includes(rosterPlayer.position)) return false
    if (rosterPlayer.game_info.is_postponed) return false
    if (rosterPlayer.game_info.time) return new Date() >= new Date(rosterPlayer.game_info.time)
    return false
  }

  // 球員物件不一定帶身分／真實狀態／守位（例如聯盟首頁），加入前補齊
  const enrichPlayer = async (player) => {
    if (player.identity !== undefined && player.real_life_status !== undefined && player.position_list !== undefined) return player
    try {
      const data = await getJson(`/api/league/${leagueId}/player-basic?player_id=${player.player_id}`)
      if (data.success) return { ...data.player, ...player, identity: player.identity ?? data.player.identity, real_life_status: player.real_life_status ?? data.player.real_life_status, position_list: player.position_list ?? data.player.position_list }
    } catch (e) {
      console.error('player-basic failed', e)
    }
    return player
  }

  const filterPositions = (player) => {
    let positionList = player.position_list
    if (!positionList) positionList = player.batter_or_pitcher === 'batter' ? 'Util' : 'P'
    const positions = positionList.split(',').map((p) => p.trim())
    const valid = positions.filter((pos) => rosterConfig[pos] && rosterConfig[pos] > 0)
    return valid.filter((p) => p !== 'NA').join(', ') || '—'
  }

  const refreshContext = async () => {
    if (!leagueId || !myManagerId) return
    try {
      const [roster] = await Promise.all([fetchMyRoster(), fetchTradeLocks()])
      const map = {}
      roster.forEach((r) => { map[String(r.player_id)] = r })
      setRosterMap(map)
    } catch (e) {
      console.error('refreshContext failed', e)
    }
  }

  useEffect(() => {
    refreshContext()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leagueId, myManagerId])

  const refreshAfterChange = async () => {
    setIsRefreshing(true)
    try {
      if (onChanged) await onChanged()
      await refreshContext()
    } finally {
      setIsRefreshing(false)
    }
  }

  // ---------------------------------------------------------------- 加入前檢查（FA）
  const preCheckAddPlayer = async (rawPlayer) => {
    resetSlotState()
    setDropCandidateID(null)

    try {
      setBusyCheck(true)

      // 0. 本週 Add 上限
      // 讀不到上限（伺服器回失敗）就略過這一步，和以前一樣；網路錯誤照樣往外丟
      const acq = await getAcquisitions(leagueId, myManagerId).catch((err) => { if (err?.data) return {}; throw err })
      if (acq.success && acq.limit !== 'No Maximum') {
        const limit = parseInt(acq.limit)
        const usage = parseInt(acq.usage)
        if (usage >= limit) {
          fail('無法加入球員', `本週的 Add 次數已達上限（${usage}/${limit}），無法再加入球員。`)
          return
        }
      }

      const [player, myRoster, settingsData] = await Promise.all([
        enrichPlayer(rawPlayer),
        fetchMyRoster(),
        getJson(`/api/league-settings?league_id=${leagueId}`),
        fetchTradeLocks(),
      ])
      const settings = settingsData.data || {}
      const cfg = settings.roster_positions || {}
      setRosterConfig(cfg)

      // 🚨 一軍球員佔著 NA 格：不能再加人
      const majorOnNaPlayers = myRoster.filter((p) => p.position === 'NA' && (p.real_life_status || '').toUpperCase() === 'MAJOR')
      if (majorOnNaPlayers.length > 0) {
        fail('無法加入球員', `[${majorOnNaPlayers.map((p) => p.name).join(', ')}] 已升上一軍，但還佔著 NA 格，請先把他移到一般格位。`, 6000)
        return
      }

      const onTeamLimit = parseInt(settings.foreigner_on_team_limit) || 999
      const activeLimit = parseInt(settings.foreigner_active_limit) || 999
      const totalRosterLimit = Object.values(cfg).reduce((sum, count) => sum + count, 0)
      const activeRosterLimit = Object.entries(cfg).filter(([key]) => !['Minor', 'NA'].includes(key)).reduce((sum, [, count]) => sum + count, 0)

      const addingForeigner = isForeigner(player)
      const status = (player.real_life_status || 'Active').toUpperCase()
      const isNaEligible = isNaEligibleStatus(status)
      const minorLimit = getNaLimit(cfg)
      const allowNa = isYes(settings.allow_injured_to_injury_slot)

      setCurrentRosterState(myRoster)
      setNaLimitState(minorLimit)
      setAllowNaToNaSlot(allowNa)

      const currentMinorCount = myRoster.filter((p) => ['NA', 'Minor'].includes(p.position)).length
      let targetSlot = 'BN'
      if (allowNa && isNaEligible && currentMinorCount < minorLimit) targetSlot = 'NA'
      setProjectedAddSlot(targetSlot)

      // 所有超標的項目一次列出（例如名單已滿、Active 名單也滿了就同時顯示）；
      // 判斷「要放棄哪一類球員」用第一個（優先序：外籍 → 名單 → Active）
      const violations = []
      const addViolation = (text, type) => violations.push({ text, type })

      if (addingForeigner) {
        const currentForeigners = myRoster.filter((p) => isForeigner(p))
        const activeForeigners = currentForeigners.filter((p) => !['NA', 'Minor'].includes(p.position))
        if (currentForeigners.length + 1 > onTeamLimit) {
          addViolation(`外籍球員名單已達上限（上限 ${onTeamLimit} 位）`, 'foreigner_limit')
        }
        const isTargetActive = !['NA', 'Minor'].includes(targetSlot)
        if (isTargetActive && activeForeigners.length + 1 > activeLimit) {
          addViolation(`Active 外籍球員已達上限（上限 ${activeLimit} 位）`, 'foreigner_active_limit')
        }
      }

      if (myRoster.length + 1 > totalRosterLimit) {
        addViolation(`名單已滿（${totalRosterLimit}/${totalRosterLimit}）`, 'roster_limit')
      }

      if (!['NA', 'Minor'].includes(targetSlot)) {
        const currentActiveCount = myRoster.filter((p) => !['NA', 'Minor'].includes(p.position)).length
        if (currentActiveCount + 1 > activeRosterLimit) {
          addViolation(`Active 名單已滿（${activeRosterLimit}/${activeRosterLimit}）`, 'active_roster_limit')
        }
      }

      const violation = violations.length > 0 ? violations.map((v) => v.text).join('、') : null
      const vType = violations[0]?.type || ''

      if (violation) {
        setLimitViolationMsg(violation)
        setViolationType(vType)
        setViolationTypes(violations.map((v) => v.type))
        setPendingAddPlayer(player)
        setDropCandidateID(null)
        setShowAddDropModal(true)
      } else {
        setPlayerToAdd(player)
        setShowConfirmAdd(true)
      }
    } catch (e) {
      console.error(e)
      fail('檢查失敗', '檢查能否加入時發生錯誤，請稍後再試')
    } finally {
      setBusyCheck(false)
    }
  }

  // 選了要放棄的人之後，重新判斷新球員會放在哪一格（NA 格可能因此空出來）
  useEffect(() => {
    if (!pendingAddPlayer || !currentRosterState) return
    const isNaEligible = isNaEligibleStatus((pendingAddPlayer.real_life_status || 'Active').toUpperCase())
    let currentMinorCount = currentRosterState.filter((p) => ['NA', 'Minor'].includes(p.position)).length
    if (dropCandidateID) {
      const dropPos = currentRosterState.find((p) => p.player_id === dropCandidateID)?.position
      if (['NA', 'Minor'].includes(dropPos)) currentMinorCount = Math.max(0, currentMinorCount - 1)
    }
    let targetSlot = 'BN'
    if (allowNaToNaSlot && isNaEligible && currentMinorCount < (naLimitState || 0)) targetSlot = 'NA'
    if (targetSlot !== projectedAddSlot) setProjectedAddSlot(targetSlot)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropCandidateID, pendingAddPlayer, currentRosterState, naLimitState, allowNaToNaSlot])

  // ---------------------------------------------------------------- 對外：加入（FA 或 Waiver 申請）
  const handleAddPlayer = async (player, isWaiver = false) => {
    if (!myManagerId) { fail('請先登入'); return }
    if (!player?.player_id) return

    if (isWaiver) {
      // 解凍日已是台灣時間今天：不能再申請
      if (isWaiverClosed(getOwnership?.(player)?.off_waiver)) {
        fail('無法申請 Waiver', WAIVER_CLOSED_TEXT, 6000)
        return
      }
      setBusyCheck(true)
      try {
        const [full, myRoster, settingsData] = await Promise.all([
          enrichPlayer(player),
          fetchMyRoster(),
          getJson(`/api/league-settings?league_id=${leagueId}`),
        ])
        const majorOnNaPlayers = myRoster.filter((p) => p.position === 'NA' && (p.real_life_status || '').toUpperCase() === 'MAJOR')
        if (majorOnNaPlayers.length > 0) {
          fail('無法申請 Waiver', `[${majorOnNaPlayers.map((p) => p.name).join(', ')}] 已升上一軍，但還佔著 NA 格，請先把他移到一般格位。`, 6000)
          return
        }
        setRosterConfig((settingsData.data || {}).roster_positions || {})
        setCurrentRosterState(myRoster)
        setPlayerToAdd(full)
        setWaiverMode(true)
        setShowConfirmAdd(true)
      } catch (e) {
        console.error('Waiver pre-check failed:', e)
        fail('檢查失敗', '檢查能否申請時發生錯誤，請稍後再試')
      } finally {
        setBusyCheck(false)
      }
    } else {
      await preCheckAddPlayer(player)
    }
  }

  // 加入並放棄
  const confirmAddDrop = async () => {
    if (!pendingAddPlayer || !dropCandidateID) return
    if (tradeLockIds.has(dropCandidateID)) {
      fail('無法 Drop', '這位球員正在處理中的交易裡，無法 Drop。')
      return
    }
    setIsAdding(true)
    try {
      // 送出前再確認一次：一軍球員佔 NA 格、交易鎖定、比賽開打（時間差：打開視窗後狀態可能已變）
      const [myRoster, locks] = await Promise.all([fetchMyRoster(), fetchTradeLocks()])
      const majorOnNaPlayers = myRoster.filter((p) => p.position === 'NA' && (p.real_life_status || '').toUpperCase() === 'MAJOR')
      if (majorOnNaPlayers.length > 0) {
        fail('無法 Add-Drop', `[${majorOnNaPlayers.map((p) => p.name).join(', ')}] 已升上一軍，但還佔著 NA 格，請先把他移到一般格位。`, 6000)
        return
      }
      if (locks.has(dropCandidateID)) {
        fail('無法 Drop', '這位球員正在處理中的交易裡，無法 Drop。')
        return
      }
      const dropNow = myRoster.find((p) => p.player_id === dropCandidateID)
      if (isDropLockedByGameStart(dropNow)) {
        fail('無法 Drop', `${dropNow.name}：比賽已開打，且他在 Active 名單中。`)
        return
      }

      let data
      try {
        const requestId = newRequestId() // 逾時重送要用同一個 id，伺服器才不會做第二次（#382）
        data = await runWithRecovery(() => addDropPlayers(leagueId, { managerId: myManagerId, addPlayerId: pendingAddPlayer.player_id, dropPlayerId: dropCandidateID, targetSlot: projectedAddSlot, requestId }), { refresh: refreshAfterChange })
      } catch (err) {
        if (!(err instanceof ApiClientError) || !err.status) throw err
        fail('Add-Drop 失敗', err.message)
        if (err.status === 409) await refreshAfterChange()
        return
      }
      {
        setShowAddDropModal(false)
        notify({
          type: 'success',
          title: '已加入並 Drop 球員',
          moves: [
            { name: pendingAddPlayer.name, from: null, to: data.slot || projectedAddSlot },
            { name: currentRosterState.find((p) => p.player_id === dropCandidateID)?.name || '球員', from: currentRosterState.find((p) => p.player_id === dropCandidateID)?.position || null, to: 'DROP' },
          ],
        }, 5000)
        await refreshAfterChange()
      }
    } catch (e) {
      console.error(e)
      if (isUnknownOutcome(e)) { await refreshAfterChange().catch(() => {}); fail('結果不確定', UNKNOWN_OUTCOME_TEXT, 9000) } else fail('交易失敗', '請稍後再試')
    } finally {
      setIsAdding(false)
      setPendingAddPlayer(null)
      setDropCandidateID(null)
      resetSlotState()
    }
  }

  // ---------------------------------------------------------------- 對外：放棄
  const handleDropPlayer = async (player) => {
    if (!myManagerId) { fail('請先登入'); return }
    setBusyCheck(true)
    try {
      const [locks, myRoster] = await Promise.all([fetchTradeLocks(), fetchMyRoster()])
      if (locks.has(player.player_id)) {
        fail('無法 Drop', '這位球員正在處理中的交易裡，無法 Drop。')
        return
      }
      const rosterPlayer = myRoster.find((p) => p.player_id === player.player_id)
      if (isDropLockedByGameStart(rosterPlayer)) {
        fail('無法 Drop', `${player.name}：比賽已開打，且他在 Active 名單中。`)
        return
      }
      setPlayerToDrop({ ...player, position: rosterPlayer?.position || player.position })
      setShowConfirmDrop(true)
    } catch (e) {
      console.error(e)
      fail('檢查失敗', '請稍後再試')
    } finally {
      setBusyCheck(false)
    }
  }

  // 確認加入（FA）／送出 Waiver 申請
  const confirmAddPlayer = async () => {
    if (!playerToAdd) return
    try {
      setIsAdding(true)
      if (waiverMode) {
        const offWaiver = getOwnership?.(playerToAdd)?.off_waiver
        try {
          await claimWaiver({ leagueId, managerId: myManagerId, playerId: playerToAdd.player_id, dropPlayerId: waiverDropPlayerId, offWaiver })
        } catch (err) {
          if (!(err instanceof ApiClientError) || !err.status) throw err
          setShowConfirmAdd(false)
          fail('Waiver 申請失敗', err.message, 15000)
          if (err.status === 409) await refreshAfterChange()
          return
        }
        setShowConfirmAdd(false)
        notify({ type: 'success', title: 'Waiver 申請已送出', message: playerToAdd.name }, 4500)
        await refreshAfterChange()
      } else {
        try {
          const requestId = newRequestId()
          await runWithRecovery(() => addPlayer(leagueId, { playerId: playerToAdd.player_id, managerId: myManagerId, position: projectedAddSlot, requestId }), { refresh: refreshAfterChange })
        } catch (err) {
          if (!(err instanceof ApiClientError) || !err.status) throw err
          setShowConfirmAdd(false)
          fail('加入失敗', err.message)
          if (err.status === 409) await refreshAfterChange() // 被別人搶先加入／已進 Waiver → 重新整理讓畫面反映最新狀態
          return
        }
        setShowConfirmAdd(false)
        notify({ type: 'success', title: '球員已加入', moves: [{ name: playerToAdd.name, from: null, to: projectedAddSlot || 'BN' }] }, 4500)
        await refreshAfterChange()
      }
    } catch (err) {
      console.error(err)
      setShowConfirmAdd(false)
      if (!waiverMode && isUnknownOutcome(err)) { await refreshAfterChange().catch(() => {}); fail('結果不確定', UNKNOWN_OUTCOME_TEXT, 9000) } else fail(waiverMode ? 'Waiver 申請失敗' : '加入失敗', '請稍後再試')
    } finally {
      setIsAdding(false)
      setPlayerToAdd(null)
      setWaiverMode(false)
      setWaiverDropPlayerId('')
      resetSlotState()
    }
  }

  // 確認 Drop
  const confirmDropPlayer = async () => {
    if (!playerToDrop) return
    try {
      setIsDropping(true)
      try {
        const requestId = newRequestId()
        await runWithRecovery(() => dropPlayer(leagueId, { playerId: playerToDrop.player_id, managerId: myManagerId, requestId }), { refresh: refreshAfterChange })
      } catch (err) {
        if (!(err instanceof ApiClientError) || !err.status) throw err
        setShowConfirmDrop(false)
        fail('Drop 失敗', err.message)
        return
      }
      setShowConfirmDrop(false)
      notify({ type: 'drop', title: '已 Drop 球員', moves: [{ name: playerToDrop.name, from: playerToDrop.position || null, to: 'DROP' }] }, 4500)
      await refreshAfterChange()
    } catch (err) {
      console.error('Drop player error:', err)
      setShowConfirmDrop(false)
      if (isUnknownOutcome(err)) { await refreshAfterChange().catch(() => {}); fail('結果不確定', UNKNOWN_OUTCOME_TEXT, 9000) } else fail('Drop 失敗', '請稍後再試')
    } finally {
      setIsDropping(false)
      setPlayerToDrop(null)
      resetSlotState()
    }
  }

  const modals = (
    <>
      {showConfirmAdd && playerToAdd && (
        <div className={modalShell}>
          <div className={modalCard}>
            <h3 className="mb-4 text-xl font-black text-slate-900 dark:text-white">
              {waiverMode ? '申請 Waiver' : '加入球員'}
            </h3>
            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
              <PlayerAvatar player={playerToAdd} size="h-12 w-12" textSize="text-lg" />
              <div>
                <div className="font-bold text-slate-900 dark:text-white">{playerToAdd.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  <span className={`font-bold ${getTeamColor(playerToAdd.team)}`}>{getTeamAbbr(playerToAdd.team)}</span> · {filterPositions(playerToAdd)}
                </div>
              </div>
            </div>
            {waiverMode ? (
              <div className="mb-5 text-sm text-slate-600 dark:text-slate-300">
                要對這位球員送出 Waiver 申請嗎？
                <div className="mt-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">⚠ 執行 Waiver 時，若完成異動後你的陣容不符合規定（例如名單人數、Active 人數或洋將名額超過上限），這筆申請會自動略過並取消，不會中斷其他申請。</div>
                <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">（選填）申請成功時，要 Drop 哪位球員：</div>
                <Dropdown
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 dark:border-white/10 dark:bg-slate-800 dark:text-white"
                  value={waiverDropPlayerId}
                  onChange={e => setWaiverDropPlayerId(e.target.value)}
                  disabled={isAdding}
                >
                  <option value="">不Drop任何球員（只 Add 此球員）</option>
                  {currentRosterState.map(o => (
                    <option key={o.player_id} value={o.player_id}>
                      {o.name || o.player_id}
                    </option>
                  ))}
                </Dropdown>
              </div>
            ) : (
              <div className="mb-5 text-sm text-slate-600 dark:text-slate-300">
                要把他加入你的球隊嗎？
                <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  加入位置：
                  <span className={`ml-1 rounded px-1.5 py-0.5 font-bold uppercase ${projectedAddSlot === 'NA' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-200'}`}>{projectedAddSlot}</span>
                </div>
              </div>
            )}

            {isAdding && (
              <div className="mb-4 flex items-center justify-center gap-3 text-cyan-600 dark:text-cyan-300">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"></div>
                <span className="text-sm font-semibold">{waiverMode ? '送出中…' : '加入中…'}</span>
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowConfirmAdd(false);
                  setPlayerToAdd(null);
                  setIsAdding(false);
                  setWaiverMode(false);
                  setWaiverDropPlayerId('');
                }}
                disabled={isAdding}
                className={ghostBtn}
              >
                取消
              </button>
              <button
                onClick={confirmAddPlayer}
                disabled={isAdding}
                className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${waiverMode ? 'bg-amber-500 hover:bg-amber-400' : 'bg-emerald-500 hover:bg-emerald-400'}`}
              >
                {isAdding ? '處理中…' : (waiverMode ? '送出申請' : '確認加入')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showConfirmDrop && playerToDrop && (
        <div className={modalShell}>
          <div className={modalCard}>
            <h3 className="mb-4 text-xl font-black text-slate-900 dark:text-white">Drop 球員</h3>
            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-red-50 p-3 dark:bg-red-500/10">
              <PlayerAvatar player={playerToDrop} size="h-12 w-12" textSize="text-lg" />
              <div className="text-sm text-slate-700 dark:text-slate-200">
                確定要 Drop <span className="font-bold text-slate-900 dark:text-white">{playerToDrop.name}</span> 嗎？
              </div>
            </div>

            {isDropping && (
              <div className="mb-4 flex items-center justify-center gap-3 text-red-600 dark:text-red-300">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"></div>
                <span className="text-sm font-semibold">Drop 中…</span>
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowConfirmDrop(false);
                  setPlayerToDrop(null);
                  setIsDropping(false);
                }}
                disabled={isDropping}
                className={ghostBtn}
              >
                取消
              </button>
              <button
                onClick={confirmDropPlayer}
                disabled={isDropping}
                className="flex-1 rounded-xl bg-red-500 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isDropping ? '處理中…' : '確認 Drop'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddDropModal && pendingAddPlayer && (
        <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-6 py-4 dark:border-red-500/30 dark:bg-red-500/10">
              <h3 className="flex items-center gap-2 text-lg font-black text-slate-900 dark:text-white">⚠️ 已達上限</h3>
              <button onClick={() => setShowAddDropModal(false)} className="text-2xl font-bold leading-none text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="關閉">×</button>
            </div>

            <div className="p-6">
              <div className="mb-4 text-sm text-slate-600 dark:text-slate-300">
                {limitViolationMsg}。要加入 <span className="font-bold text-slate-900 dark:text-white">{pendingAddPlayer.name}</span>，必須先 Drop <span className="font-bold text-red-600 dark:text-red-400">{violationType.includes('foreigner') ? '一位外籍球員' : '一位球員'}</span>。
              </div>

              <div className="mb-5 flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-center gap-3">
                  <div className="text-xl font-black text-emerald-500">+</div>
                  <PlayerAvatar player={pendingAddPlayer} />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{pendingAddPlayer.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">加入位置：<span className="rounded border border-slate-300 px-1 font-bold uppercase dark:border-white/20">{projectedAddSlot}</span></div>
                  </div>
                </div>
              </div>

              <h4 className="mb-2 text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">
                選擇要 Drop 的{violationTypes.some((t) => t.includes('foreigner')) ? '外籍球員' : '球員'}
              </h4>
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {currentRosterState.map(p => {
                  const playerDetail = p;
                  const playerSlot = currentRosterState.find(rp => rp.player_id === p.player_id)?.position;

                  // Filter logic: If violation is foreigner specific, only show foreigners
                  if (violationTypes.some((t) => t === 'foreigner_limit' || t === 'foreigner_active_limit')) {
                    if (playerDetail.identity?.toLowerCase() !== 'foreigner') return null;
                  }

                  // If adding an active player and the blocker requires freeing active capacity,
                  // NA/Minor drop candidates must be disabled.
                  const requiresActiveDrop = violationTypes.some((t) => t === 'roster_limit' || t === 'active_roster_limit' || t === 'foreigner_active_limit');
                  const isAddActive = !isNaEligibleStatus(pendingAddPlayer?.real_life_status || 'Active');
                  const isBlockedByActiveLimit = requiresActiveDrop && isAddActive && ['NA', 'Minor'].includes(playerSlot);

                  const isLocked = tradeLockIds.has(p.player_id);
                  const isGameLocked = isDropLockedByGameStart(p);
                  const isSelected = dropCandidateID === p.player_id;

                  const slotTag = playerSlot && (
                    <div className="text-xs text-slate-500 dark:text-slate-400">目前位置：<span className="rounded border border-slate-300 px-1 font-bold uppercase dark:border-white/20">{playerSlot}</span></div>
                  );

                  if (isBlockedByActiveLimit || isLocked || isGameLocked) {
                    const reason = isBlockedByActiveLimit ? '🚫 不可選' : isLocked ? '🔒 交易中' : '🔒 比賽中';
                    return (
                      <div key={p.player_id} className="flex cursor-not-allowed items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 opacity-60 dark:border-white/10 dark:bg-white/5">
                        <div className="flex items-center gap-3">
                          <PlayerAvatar player={playerDetail} size="h-9 w-9" className="grayscale" />
                          <div>
                            <div className="font-bold text-slate-500 dark:text-slate-400">{playerDetail.name}</div>
                            {slotTag}
                            {isBlockedByActiveLimit && <div className="text-[11px] text-amber-600 dark:text-amber-300">Drop NA 球員無法空出 Active 名額，所以不能選。</div>}
                          </div>
                        </div>
                        <div className="text-xs font-bold text-slate-500">{reason}</div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={p.player_id}
                      onClick={() => setDropCandidateID(p.player_id)}
                      className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 transition-colors ${isSelected ? 'border-red-500 bg-red-500/10' : 'border-slate-200 bg-white hover:border-slate-400 dark:border-white/10 dark:bg-slate-800/60 dark:hover:border-white/30'}`}
                    >
                      <div className="flex items-center gap-3">
                        <PlayerAvatar player={playerDetail} size="h-9 w-9" />
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white">{playerDetail.name}</div>
                          {slotTag}
                        </div>
                      </div>
                      {isSelected && <div className="text-sm font-bold text-red-600 dark:text-red-400">Drop</div>}
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button onClick={() => setShowAddDropModal(false)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10">取消</button>
                {(() => {
                  const dropPlayerInRoster = currentRosterState.find(p => p.player_id === dropCandidateID);
                  const isDropActive = dropPlayerInRoster && !['NA', 'Minor'].includes(dropPlayerInRoster.position);

                  // 如果限制是「先發名額」類，放棄的球員必須在先發格位，才能空出名額
                  const requiresActiveDrop = violationTypes.some((t) => t === 'roster_limit' || t === 'active_roster_limit' || t === 'foreigner_active_limit');
                  const isAddActive = !isNaEligibleStatus(pendingAddPlayer?.real_life_status || 'Active');
                  const isInvalidDropForActiveLimit = requiresActiveDrop && isAddActive && !isDropActive;
                  const disabled = !dropCandidateID || isAdding || isInvalidDropForActiveLimit;

                  return (
                    <button
                      onClick={confirmAddDrop}
                      disabled={disabled}
                      className={`rounded-xl px-6 py-2 text-sm font-bold shadow-lg transition-colors ${disabled ? 'cursor-not-allowed bg-slate-200 text-slate-400 shadow-none dark:bg-slate-700 dark:text-slate-500' : 'bg-emerald-500 text-white hover:bg-emerald-400'}`}
                    >
                      {isInvalidDropForActiveLimit ? '請改選 Active 球員' : (isAdding ? '處理中…' : '確認 Add & Drop')}
                    </button>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {isRefreshing && (
        <div className="fixed inset-0 z-[100010] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="flex items-center gap-4 rounded-2xl bg-white dark:bg-slate-950 px-6 py-5 shadow-2xl">
            <div className="h-7 w-7 animate-spin rounded-full border-4 border-cyan-400 border-t-transparent"></div>
            <span className="text-lg font-bold text-slate-900 dark:text-white">更新中…</span>
          </div>
        </div>
      )}
      {busyCheck && (
        <div className="fixed inset-0 z-[100005] flex items-center justify-center bg-black/20">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-cyan-400 border-t-transparent"></div>
        </div>
      )}
    </>
  )

  // 給球員詳細視窗顯示「交易鎖定中」「比賽中不能放棄」用
  const isPlayerLocked = (player) => Boolean(player?.player_id) && tradeLockIds.has(player.player_id)
  const isDropLocked = (player) => Boolean(player?.player_id) && isDropLockedByGameStart(rosterMap[String(player.player_id)])

  return { handleAddPlayer, handleDropPlayer, modals, isPlayerLocked, isDropLocked, refreshContext }
}
