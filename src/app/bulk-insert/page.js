'use client'
import { Button } from '@/components/ui/button'
import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog"


// 樣式（對齊登入頁淺色風格，深淺色並存）
const CARD_CLS = 'rounded-2xl border border-slate-200 bg-white/90 p-5 shadow-sm backdrop-blur dark:border-slate-800 dark:bg-slate-900/70'
const H2_CLS = 'mb-4 text-lg font-black text-slate-900 dark:text-white'
const LABEL_CLS = 'mb-1 block text-xs font-bold text-slate-500 dark:text-slate-400'
const INPUT_CLS = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/60 dark:border-slate-700 dark:bg-slate-800/60 dark:text-white dark:placeholder-slate-500'
const BTN_CLS = 'bg-cyan-600 font-bold text-white shadow-lg shadow-cyan-500/20 hover:bg-cyan-500 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400'
const TH_CLS = 'border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold text-slate-500 dark:border-slate-700 dark:bg-white/5 dark:text-slate-400'
const TD_CLS = 'border border-slate-200 px-2 py-1 dark:border-slate-700'

export default function BulkInsertPage() {

  const todayStr = new Date().toISOString().split('T')[0]
  const [submittedTeams, setSubmittedTeams] = useState([])
  const [newMakeupGame, setNewMakeupGame] = useState({ game_no: '', date: '', time: '', away: '', home: '', stadium: '' })


  const [makeupGames, setMakeupGames] = useState([])
  const [loadingMakeups, setLoadingMakeups] = useState(false)
  const [scheduleDate, setScheduleDate] = useState(todayStr)
  const [schedules, setSchedules] = useState([])
  const [editingSchedule, setEditingSchedule] = useState(null)

  const [text, setText] = useState('')
  const [date, setDate] = useState(todayStr)
  const [isMajor, setIsMajor] = useState(true)
  const [isPitcher, setIsPitcher] = useState(false)

  const [lineupDate, setLineupDate] = useState(todayStr)
  const [lineupTeam, setLineupTeam] = useState('')
  const [battingOrder, setBattingOrder] = useState(Array(9).fill(''))

  const [moveText, setMoveText] = useState('')
  const [moveDate, setMoveDate] = useState(todayStr)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMessage, setDialogMessage] = useState('')


  const [rewardManagerId, setRewardManagerId] = useState('')
  const [rewardEvent, setRewardEvent] = useState('')
  const [rewardAmount, setRewardAmount] = useState('')
  const [managers, setManagers] = useState([])

  const [starterName, setStarterName] = useState('')
  const [starterDate, setStarterDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    return d.toISOString().split('T')[0]
  })
  const [startingPitchers, setStartingPitchers] = useState([])

  // 投手違規名單
  const [violationWeek, setViolationWeek] = useState('')
  const [violationManagerId, setViolationManagerId] = useState('')
  const [violationLoading, setViolationLoading] = useState(false)
  const [violationList, setViolationList] = useState([])
  const weeks = Array.from({ length: 18 }, (_, i) => `W${i + 1}`)

  const handleLoadMakeupGames = async () => {
    setLoadingMakeups(true)
    const res = await fetch('/api/schedule/ppd_schedule')
    const result = await res.json()
    if (res.ok) {
      setMakeupGames(result)
    }
    setLoadingMakeups(false)
  }

  const loadScheduleByDate = async () => {
    const res = await fetch(`/api/schedule/daily?date=${scheduleDate}`)
    const result = await res.json()
    if (res.ok) {
      setSchedules(result)
    }
  }


  const handleEditSchedule = (schedule) => {
    setEditingSchedule({ ...schedule })  // 深拷貝避免直接改原資料
  }

  const handleScheduleChange = (field, value) => {
    setEditingSchedule(prev => ({ ...prev, [field]: value }))
  }

  const handleSubmitSchedule = async () => {
    const res = await fetch('/api/schedule/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editingSchedule),
    })
    const result = await res.json()

    if (res.ok) {
      setDialogMessage(editingSchedule.uuid ? '✅ 賽程更新成功' : '✅ 新增賽程成功')
      // 如果是延期，且補賽資訊都有填，就新增一筆補賽記錄
      if (
        editingSchedule.is_postponed &&
        editingSchedule.makeup_date &&
        editingSchedule.makeup_time &&
        editingSchedule.makeup_stadium
      ) {
        await fetch('/api/schedule/edit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: editingSchedule.makeup_date,
            time: editingSchedule.makeup_time,
            game_no: editingSchedule.game_no,
            away: editingSchedule.away,
            home: editingSchedule.home,
            stadium: editingSchedule.makeup_stadium,
            is_postponed: false,
          }),
        })
      }

      setEditingSchedule(null)
      await loadScheduleByDate()
    } else {
      setDialogMessage(`❌ 錯誤：${result.error || '請稍後再試'}`)
    }
    setDialogOpen(true)
  }

  const loadSubmittedTeams = async () => {
    const res = await fetch(`/api/starting-lineup/teams?date=${lineupDate}`)
    const result = await res.json()
    if (res.ok && Array.isArray(result)) {
      setSubmittedTeams(result)
    }
  }
  
  const handleBattingChange = (index, value) => {
    const updated = [...battingOrder]
    updated[index] = value
    setBattingOrder(updated)
  }

  const handleSubmitNewMakeupGame = async () => {
    const { game_no, date, time, away, home, stadium } = newMakeupGame
    if (!game_no || !date || !time || !away || !home || !stadium) {
      setDialogMessage('⚠️ 請完整填寫所有欄位')
      setDialogOpen(true)
      return
    }

    const res = await fetch('/api/schedule/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        game_no,
        date,
        time,
        away,
        home,
        stadium,
        is_postponed: false,
      }),
    })

    const result = await res.json()
    if (res.ok) {
      setDialogMessage('✅ 補賽新增成功')
      setNewMakeupGame({ game_no: '', date: '', time: '', away: '', home: '', stadium: '' })
      await handleLoadMakeupGames()
    } else {
      setDialogMessage(`❌ 錯誤：${result.error || '請稍後再試'}`)
    }
    setDialogOpen(true)
  }

  
  const handleSubmitLineup = async () => {
    if (!lineupTeam) {
      setDialogMessage('⚠️ 請先選擇球隊')
      setDialogOpen(true)
      return
    }
  
    if (battingOrder.some(name => !name.trim())) {
      setDialogMessage('⚠️ 所有九個打序欄位都必須填寫')
      setDialogOpen(true)
      return
    }
  
    const rows = battingOrder.map((name, i) => ({
      date: lineupDate,
      team: lineupTeam,
      name: name.trim(),
      batting_no: i + 1,
    }))
  
    const res = await fetch('/api/starting-lineup/insert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rows),
    })
  
    const result = await res.json()
    if (res.ok) {
      setDialogMessage('✅ 打序登錄成功')
      setBattingOrder(Array(9).fill(''))
      await loadSubmittedTeams() // ⬅️ 登錄成功後重新載入列表
    } else {
      setDialogMessage(`❌ 錯誤：${result.error || '請稍後再試'}`)
    }
    setDialogOpen(true)
  }
  


  const handleInsertStarter = async () => {
    if (!starterDate || !starterName) return
  
    const res = await fetch('/api/starting-pitcher/insert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: starterDate, name: starterName }),
    })
    const result = await res.json()
  
    if (res.ok) {
      setStarterName('') // ⬅️ 清空輸入欄位
      setDialogMessage('✅ 先發投手已登錄成功')
      setDialogOpen(true)
      await loadTomorrowStarters()
    } else {
      setDialogMessage(`❌ 錯誤：${result.error || '請稍後再試'}`)
      setDialogOpen(true)
    }
  }
  
  const loadTomorrowStarters = async () => {
    const res = await fetch(`/api/starting-pitcher/load?date=${starterDate}`)
    const result = await res.json()
    if (res.ok) {
      setStartingPitchers(result)
    }
  }
  
  
  const handleSubmit = async () => {
    const endpoint = isPitcher ? '/api/pitching-insert' : '/api/bulk-insert'

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, date, isMajor }),
    })
    const result = await res.json()

    if (res.ok) {
      setText('')
      
      // 調用更新分數 API 並根據回應顯示適當訊息
      const updateRes = await fetch('/api/updateWeeklyScores', { method: 'POST' })
      const updateResult = await updateRes.json()
      
      if (updateRes.ok) {
        const scoreType = updateResult.isPostseason ? '季後賽得分' : '週得分'
        setDialogMessage(`✅ 成績匯入成功，並已自動更新${scoreType}。`)
      } else {
        setDialogMessage('✅ 成績匯入成功，但分數更新失敗。')
      }
    } else {
      setDialogMessage(`❌ 成績匯入失敗：${result.error || '請稍後再試。'}`)
    }
    setDialogOpen(true)
  }

  const handleMovementSubmit = async () => {
    const res = await fetch('/api/movement-insert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: moveText, date: moveDate }),
    })
    const result = await res.json()

    if (res.ok) {
      setMoveText('')
      setDialogMessage('✅ 異動登錄成功')
    } else {
      setDialogMessage(`❌ 異動失敗：${result.error || '請稍後再試。'}`)
    }
    setDialogOpen(true)
  }

  const handleSubmitReward = async () => {
    if (!rewardManagerId || !rewardEvent || !rewardAmount) {
      setDialogMessage('⚠️ 請完整填寫所有欄位')
      setDialogOpen(true)
      return
    }
  
    const res = await fetch('/api/rewards/insert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manager: rewardManagerId,
        event: rewardEvent,
        awards: parseInt(rewardAmount, 10),
      }),
    })
  
    const result = await res.json()
    if (res.ok) {
      setDialogMessage('✅ 獎金登錄成功')
      setRewardManagerId('')
      setRewardEvent('')
      setRewardAmount('')
    } else {
      setDialogMessage(`❌ 錯誤：${result.error || '請稍後再試'}`)
    }
    setDialogOpen(true)
  }

  const fetchViolationList = async () => {
    const res = await fetch('/api/pitcher_violation')
    const result = await res.json()
    if (res.ok) setViolationList(result)
  }

  const handleAddViolation = async () => {
    if (!violationWeek || !violationManagerId) {
      setDialogMessage('⚠️ 請選擇週次與球隊')
      setDialogOpen(true)
      return
    }
    setViolationLoading(true)
    const res = await fetch('/api/pitcher_violation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week: violationWeek, manager_id: violationManagerId })
    })
    const result = await res.json()
    if (res.ok) {
      setDialogMessage('✅ 違規名單已新增')
      setViolationWeek('')
      setViolationManagerId('')
      fetchViolationList()
    } else {
      setDialogMessage(`❌ 錯誤：${result.error || '請稍後再試'}`)
    }
    setViolationLoading(false)
    setDialogOpen(true)
  }

  useEffect(() => {
    const fetchManagers = async () => {
      const res = await fetch('/api/rewards/managers')
      const result = await res.json()
      if (res.ok) {
        setManagers(result)
      }
    }
    fetchManagers()
  }, [])

  useEffect(() => {
    loadTomorrowStarters()
  }, [starterDate])

  useEffect(() => {
    loadSubmittedTeams()
  }, [lineupDate]) // 👈 每當 lineupDate 改變就重新載入球隊列表

  useEffect(() => {
    fetchViolationList()
  }, [])

  return (
    <>
      <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
        <div>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">資料登錄工具</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">成績、異動、賽程、獎金與球員資料的手動登錄。送出前請再確認內容。</p>
        </div>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>成績批次匯入</h2>

        <div className="mb-4 flex gap-4 items-center flex-wrap">
          <div>
            <label className={LABEL_CLS}>比賽日期</label>
            <input
              type="date"
              className={INPUT_CLS}
              value={date}
              onChange={e => setDate(e.target.value)}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>一軍</label>
            <select
              className={INPUT_CLS}
              value={isMajor ? '1' : '0'}
              onChange={e => setIsMajor(e.target.value === '1')}
            >
              <option value="1">是</option>
              <option value="0">否</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>匯入類型</label>
            <select
              className={INPUT_CLS}
              value={isPitcher ? 'pitcher' : 'batter'}
              onChange={e => setIsPitcher(e.target.value === 'pitcher')}
            >
              <option value="batter">打者</option>
              <option value="pitcher">投手</option>
            </select>
          </div>
        </div>

        <textarea
          className={`${INPUT_CLS} h-96 w-full p-3 font-mono`}
          placeholder="貼上打者或投手數據..."
          value={text}
          onChange={e => setText(e.target.value)}
        />
        <Button onClick={handleSubmit} className={`${BTN_CLS} mt-4`}>送出</Button>

        {/* 🔽 升降異動欄位 */}
        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>球員升降登錄</h2>
        <div className="mb-3">
          <label className={LABEL_CLS}>異動日期</label>
          <input
            type="date"
            className={INPUT_CLS}
            value={moveDate}
            onChange={e => setMoveDate(e.target.value)}
          />
        </div>
        <textarea
          className={`${INPUT_CLS} h-64 w-full p-3 font-mono`}
          placeholder="無須貼上日期"
          value={moveText}
          onChange={e => setMoveText(e.target.value)}
        />
        <Button onClick={handleMovementSubmit} className={`${BTN_CLS} mt-4`}>送出升降異動</Button>


        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>登錄先發投手（明日）</h2>
        <div className="mb-3 flex gap-3 flex-wrap items-center">
          <div>
            <label className={LABEL_CLS}>日期</label>
            <input
              type="date"
              className={INPUT_CLS}
              value={starterDate}
              onChange={(e) => setStarterDate(e.target.value)}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>投手名稱</label>
            <input
              type="text"
              className={INPUT_CLS}
              placeholder="如：古林睿煬"
              value={starterName}
              onChange={(e) => setStarterName(e.target.value)}
            />
          </div>
          <Button className={BTN_CLS} onClick={handleInsertStarter}>送出先發投手</Button>
        </div>

        <div className="mt-4 text-sm">
          <span className="font-semibold">明日已登錄先發：</span>
          {startingPitchers.length === 0
            ? <span className="text-slate-500 dark:text-slate-400 ml-1">尚無資料</span>
            : startingPitchers.map((p, i) => (
                <span key={i} className="inline-block bg-sky-100 dark:bg-sky-500/15 text-cyan-800 dark:text-cyan-300 font-medium px-2 py-0.5 rounded mr-2 mt-1">
                  {p.name}
                </span>
              ))}
        </div>

        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>今日打序登錄</h2>
        <div className="flex flex-wrap gap-4 mb-4">
          {/* 日期 */}
          <div>
            <label className={LABEL_CLS}>日期</label>
            <input
              type="date"
              className={INPUT_CLS}
              value={lineupDate}
              onChange={(e) => setLineupDate(e.target.value)}
            />
          </div>

          {/* 球隊選單 */}
          <div>
            <label className={LABEL_CLS}>球隊</label>
            <select
              className={INPUT_CLS}
              value={lineupTeam}
              onChange={(e) => setLineupTeam(e.target.value)}
            >
              <option value="">請選擇</option>
              <option>統一獅</option>
              <option>樂天桃猿</option>
              <option>富邦悍將</option>
              <option>味全龍</option>
              <option>中信兄弟</option>
              <option>台鋼雄鷹</option>
            </select>
          </div>
        </div>

        {/* 1～9棒 */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 mb-4">
          {battingOrder.map((name, idx) => (
            <div key={idx}>
              <label className="text-sm">第 {idx + 1} 棒</label>
              <input
                type="text"
                className={`${INPUT_CLS} w-full`}
                value={name}
                onChange={(e) => handleBattingChange(idx, e.target.value)}
                placeholder="球員名稱"
              />
            </div>
          ))}
        </div>

        <Button className={BTN_CLS} onClick={handleSubmitLineup}>送出打序</Button>
        
        <div className="mt-4 text-sm">
          <span className="font-semibold">今日已登錄打序球隊：</span>
          {submittedTeams.length === 0
            ? <span className="text-slate-500 dark:text-slate-400 ml-1">尚無資料</span>
            : submittedTeams.map((team, idx) => (
                <span key={idx} className="inline-block bg-green-100 dark:bg-green-500/15 text-green-700 dark:text-green-300 font-medium px-2 py-0.5 rounded mr-2 mt-1">
                  {team}
                </span>
              ))}
        </div>


        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>獎金登錄</h2>
        <div className="flex flex-wrap gap-4 mb-4">
          <div>
            <label className={LABEL_CLS}>球隊（Manager）</label>
            <select
              className={INPUT_CLS}
              value={rewardManagerId}
              onChange={(e) => setRewardManagerId(e.target.value)}
            >
              <option value="">請選擇</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>{m.team_name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>事件</label>
            <input
              type="text"
              className={INPUT_CLS}
              placeholder="如：單週冠軍"
              value={rewardEvent}
              onChange={(e) => setRewardEvent(e.target.value)}
            />
          </div>
          <div>
            <label className={LABEL_CLS}>獎金金額</label>
            <input
              type="number"
              className={INPUT_CLS}
              placeholder="例如 1000"
              value={rewardAmount}
              onChange={(e) => setRewardAmount(e.target.value)}
            />
          </div>
        </div>
        <Button className={BTN_CLS} onClick={handleSubmitReward}>送出獎金登錄</Button>

        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>編輯每日賽程</h2>

        <div className="flex items-center gap-4 mb-4">
          <input
            type="date"
            value={scheduleDate}
            onChange={(e) => setScheduleDate(e.target.value)}
            className={INPUT_CLS}
          />
          <Button className={BTN_CLS} onClick={loadScheduleByDate}>載入賽程</Button>
        </div>

        <ul className="text-sm mb-4 space-y-2">
          {schedules.map((game, idx) => (
            <li key={idx} className="flex flex-col rounded-lg border border-slate-200 p-2 dark:border-slate-700 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <span className="font-medium">{game.time}</span> ｜ {game.away} vs {game.home} ｜ {game.stadium}
              </div>
              <Button className={BTN_CLS} size="sm" onClick={() => handleEditSchedule(game)}>編輯</Button>
            </li>
          ))}
        </ul>

        {/* 編輯表單 */}
        {editingSchedule && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-white/5">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">編輯賽程</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              <div>
              <label className={LABEL_CLS}>日期</label>
              <input
                className={INPUT_CLS}
                value={editingSchedule.date}
                type="date"
                onChange={(e) => handleScheduleChange('date', e.target.value)}
              />
              </div>
              <div>
              <label className={LABEL_CLS}>時間</label>
              <input
                className={INPUT_CLS}
                value={editingSchedule.time}
                placeholder="時間，例如 18:35"
                onChange={(e) => handleScheduleChange('time', e.target.value)}
              />
              </div>
              <div>
              <label className={LABEL_CLS}>賽事編號</label>
              <input
                className={INPUT_CLS}
                value={editingSchedule.game_no}
                placeholder="Game No"
                onChange={(e) => handleScheduleChange('game_no', e.target.value)}
              />
              </div>
              <div>
              <label className={LABEL_CLS}>客隊</label>
              <input
                className={INPUT_CLS}
                value={editingSchedule.away}
                placeholder="客隊"
                onChange={(e) => handleScheduleChange('away', e.target.value)}
              />
              </div>
              <div>
              <label className={LABEL_CLS}>主隊</label>
              <input
                className={INPUT_CLS}
                value={editingSchedule.home}
                placeholder="主隊"
                onChange={(e) => handleScheduleChange('home', e.target.value)}
              />
              </div>
              <div>
              <label className={LABEL_CLS}>球場</label>
              <input
                className={INPUT_CLS}
                value={editingSchedule.stadium}
                placeholder="球場"
                onChange={(e) => handleScheduleChange('stadium', e.target.value)}
              />
              </div>
              <select
                className={INPUT_CLS}
                value={editingSchedule.is_postponed ? '1' : '0'}
                onChange={(e) => handleScheduleChange('is_postponed', e.target.value === '1')}
              >
                <option value="0">正常進行</option>
                <option value="1">延賽</option>
              </select>
              {editingSchedule.is_postponed && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mt-4">
                  <input
                    className={INPUT_CLS}
                    placeholder="補賽日期，如 2025-05-25 或 待定"
                    value={editingSchedule.makeup_date || ''}
                    onChange={(e) => handleScheduleChange('makeup_date', e.target.value)}
                  />
                  <input
                    className={INPUT_CLS}
                    placeholder="補賽時間，如 18:35 或 待定"
                    value={editingSchedule.makeup_time || ''}
                    onChange={(e) => handleScheduleChange('makeup_time', e.target.value)}
                  />
                  <input
                    className={INPUT_CLS}
                    placeholder="補賽球場，如 洲際 或 待定"
                    value={editingSchedule.makeup_stadium || ''}
                    onChange={(e) => handleScheduleChange('makeup_stadium', e.target.value)}
                  />
                </div>
              )}

            </div>

            <div className="flex gap-4 mt-3">
              <Button className={BTN_CLS} onClick={handleSubmitSchedule}>送出修改</Button>
              <Button variant="outline" onClick={() => setEditingSchedule(null)}>取消</Button>
            </div>
          </div>
        )}

        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>獨立新增補賽</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mb-4">
          <input className={INPUT_CLS} placeholder="Game No" value={newMakeupGame.game_no}
            onChange={(e) => setNewMakeupGame({ ...newMakeupGame, game_no: e.target.value })} />
          <input className={INPUT_CLS} placeholder="日期" type="date" value={newMakeupGame.date}
            onChange={(e) => setNewMakeupGame({ ...newMakeupGame, date: e.target.value })} />
          <input className={INPUT_CLS} placeholder="時間" value={newMakeupGame.time}
            onChange={(e) => setNewMakeupGame({ ...newMakeupGame, time: e.target.value })} />
          <input className={INPUT_CLS} placeholder="客隊" value={newMakeupGame.away}
            onChange={(e) => setNewMakeupGame({ ...newMakeupGame, away: e.target.value })} />
          <input className={INPUT_CLS} placeholder="主隊" value={newMakeupGame.home}
            onChange={(e) => setNewMakeupGame({ ...newMakeupGame, home: e.target.value })} />
          <input className={INPUT_CLS} placeholder="球場" value={newMakeupGame.stadium}
            onChange={(e) => setNewMakeupGame({ ...newMakeupGame, stadium: e.target.value })} />
        </div>
        <Button className={BTN_CLS} onClick={handleSubmitNewMakeupGame}>送出新增補賽</Button>


        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>補賽賽程查詢</h2>
        <Button className={BTN_CLS} onClick={handleLoadMakeupGames}>載入補賽賽程</Button>

        {loadingMakeups ? (
          <p className="text-sm mt-2 text-slate-500 dark:text-slate-400">載入中...</p>
        ) : makeupGames.length === 0 ? (
          <p className="text-sm mt-2 text-slate-500 dark:text-slate-400">尚無補賽資料</p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="min-w-full table-auto border border-slate-200 text-sm dark:border-slate-700">
              <thead>
                <tr>
                  <th className={TH_CLS}>Game No</th>
                  <th className={TH_CLS}>場次</th>
                  <th className={TH_CLS}>日期</th>
                  <th className={TH_CLS}>時間</th>
                  <th className={TH_CLS}>對戰</th>
                  <th className={TH_CLS}>球場</th>
                  <th className={TH_CLS}>是否延期</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(makeupGames).map(([gameNo, games]) => (
                  games.map((game, idx) => (
                    <tr key={`${gameNo}-${idx}`} className="text-center">
                      {idx === 0 && (
                        <td className={`${TD_CLS} font-semibold`} rowSpan={games.length}>
                          {gameNo}
                        </td>
                      )}
                      <td className={TD_CLS}>{idx + 1}</td>
                      <td className={TD_CLS}>{game.date}</td>
                      <td className={TD_CLS}>{game.time}</td>
                      <td className={TD_CLS}>{game.away} vs {game.home}</td>
                      <td className={TD_CLS}>{game.stadium}</td>
                      <td className={TD_CLS}>{game.is_postponed ? '是（原延期）' : '否（補賽）'}</td>
                    </tr>
                  ))
                ))}
              </tbody>
            </table>
          </div>

        )}

        </section>
        <section className={CARD_CLS}>
        <h2 className={H2_CLS}>投手違規名單登錄</h2>
        <div className="flex flex-wrap gap-4 mb-4 items-end">
          <div>
            <label className={LABEL_CLS}>週次</label>
            <select className={INPUT_CLS} value={violationWeek} onChange={e => setViolationWeek(e.target.value)}>
              <option value="">請選擇</option>
              {weeks.map(w => <option key={w} value={w}>{w}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL_CLS}>球隊（Manager）</label>
            <select className={INPUT_CLS} value={violationManagerId} onChange={e => setViolationManagerId(e.target.value)}>
              <option value="">請選擇</option>
              {managers.map(m => <option key={m.id} value={m.id}>{m.team_name}</option>)}
            </select>
          </div>
          <Button className={BTN_CLS} onClick={handleAddViolation} disabled={violationLoading}>新增違規</Button>
        </div>
        <div className="mb-6">
          <h3 className="mb-2 font-bold text-slate-900 dark:text-white">已登錄違規名單</h3>
          <table className="min-w-[300px] table-auto border border-slate-200 text-sm dark:border-slate-700">
            <thead>
              <tr>
                <th className={TH_CLS}>週次</th>
                <th className={TH_CLS}>球隊</th>
              </tr>
            </thead>
            <tbody>
              {violationList.length === 0 ? (
                <tr><td colSpan={2} className="text-center text-slate-400 dark:text-slate-500">尚無資料</td></tr>
              ) : violationList.map(v => (
                <tr key={v.id}>
                  <td className={TD_CLS}>{v.week}</td>
                  <td className={TD_CLS}>{v.managers?.team_name || v.manager_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        </section>
      </div>

      {/* ✅ 提示結果 Dialog 共用 */}
      <AlertDialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>操作結果</AlertDialogTitle>
            <AlertDialogDescription>
              {dialogMessage}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setDialogOpen(false)}>關閉</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 新增球員表單 */}
      <div className="mx-auto max-w-5xl px-4 pb-8 sm:px-6">
      <section className={CARD_CLS}>
      <h2 className={H2_CLS}>新增球員</h2>
      <form
        className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mb-8"
        onSubmit={async e => {
          e.preventDefault();
          const form = e.target;
          const Name = form.Name.value.trim();
          const Team = form.Team.value.trim();
          const 原名 = form.原名.value.trim();
          const pitch_side = form.pitch_side.value.trim();
          const identity = form.identity.value.trim();
          const B_or_P = form.B_or_P.value.trim();
          if (!Name || !Team || !原名 || !pitch_side || !identity || !B_or_P) {
            setDialogMessage('⚠️ 所有欄位皆為必填');
            setDialogOpen(true);
            return;
          }
          const res = await fetch('/api/playerslist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ Name, Team, 原名, pitch_side, identity, B_or_P })
          });
          const result = await res.json();
          if (res.ok) {
            setDialogMessage('✅ 新增球員成功');
            form.reset();
          } else {
            setDialogMessage(`❌ 新增球員失敗：${result.error || '請稍後再試'}`);
          }
          setDialogOpen(true);
        }}
      >
        <div>
          <label className={LABEL_CLS}>姓名</label>
          <input name="Name" required className={`${INPUT_CLS} w-full`} placeholder="球員姓名" />
        </div>
        <div>
          <label className={LABEL_CLS}>所屬球隊</label>
          <input name="Team" required className={`${INPUT_CLS} w-full`} placeholder="所屬球隊" />
        </div>
        <div>
          <label className={LABEL_CLS}>原名</label>
          <input name="原名" required className={`${INPUT_CLS} w-full`} placeholder="原名" />
        </div>
        <div>
          <label className={LABEL_CLS}>左/右投</label>
          <input name="pitch_side" className={`${INPUT_CLS} w-full`} placeholder="左/右投" />
        </div>
        <div>
          <label className={LABEL_CLS}>身份</label>
          <select name="identity" required className={`${INPUT_CLS} w-full`}>
            <option value="">請選擇</option>
            <option value="本土">本土</option>
            <option value="洋將">洋將</option>
          </select>
        </div>
        <div>
          <label className={LABEL_CLS}>打/投</label>
          <select name="B_or_P" required className={`${INPUT_CLS} w-full`}>
            <option value="">請選擇</option>
            <option value="Batter">打者</option>
            <option value="Pitcher">投手</option>
          </select>
        </div>
        <div className="sm:col-span-2 md:col-span-3">
          <button type="submit" className={`${BTN_CLS} rounded-lg px-4 py-2 text-sm`}>送出新增球員</button>
        </div>
      </form>
      </section>
      </div>

    </>
  )
}
