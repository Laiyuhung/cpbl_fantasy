'use client'

import { useState, useEffect, useRef } from 'react'
import AdminAccessDenied from '@/components/admin/AdminAccessDenied'
import { useRouter } from 'next/navigation'
import { formatStatDisplayValue } from '@/lib/shared/statDisplayFormat'
import { getUsernameInfo } from '@/lib/client/usernameClient'
import { errMsg } from '@/lib/client/clientError'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import { createTrailingRunner } from '@/lib/shared/trailingRunner'

export default function StatsEntryPage() {
  const router = useRouter()

  // Get Taiwan today's date
  const getTaiwanToday = taiwanToday

  // Common states
  const [date, setDate] = useState(getTaiwanToday())
  const [isAdmin, setIsAdmin] = useState(false)
  const [checkingAdmin, setCheckingAdmin] = useState(true)
  const [playerMap, setPlayerMap] = useState({}) // name -> [{player_id, team}]

  // Games for date (ALL games, both major and minor)
  const [gamesForDate, setGamesForDate] = useState([])
  const [fetchingGames, setFetchingGames] = useState(false)
  const [selectedGameUuid, setSelectedGameUuid] = useState('')
  const [detectedTeam, setDetectedTeam] = useState('')
  const [awayScore, setAwayScore] = useState('')
  const [homeScore, setHomeScore] = useState('')
  const [scoreUpdating, setScoreUpdating] = useState(false)
  // 對戰與排名結算：停手 8 秒後才打一次 API（見 trailingRunner）；離開頁面時補打
  const matchupRefreshText = useRef('')
  const matchupRefresh = useRef(null)
  if (!matchupRefresh.current) {
    matchupRefresh.current = createTrailingRunner(() => {
      const okText = matchupRefreshText.current
      const isCurrent = (m) => m.type === 'success' && m.text.startsWith(okText)
      setMessage((m) => (isCurrent(m) ? { type: 'success', text: `${okText}（對戰與排名更新中…）` } : m))
      return fetch('/api/admin/update-matchup-scores', { method: 'POST', keepalive: true })
        .then((r) => r.json().catch(() => ({})))
        .then((d) => setMessage((m) => (isCurrent(m)
          ? { type: 'success', text: d.success ? `${okText}（對戰與排名已更新）` : `${okText}（⚠️ 對戰與排名更新失敗：${d.error || '未知錯誤'}，每小時會自動補上）` }
          : m)))
        .catch((e) => setMessage((m) => (isCurrent(m)
          ? { type: 'success', text: `${okText}（⚠️ 對戰與排名更新失敗：${errMsg(e)}，每小時會自動補上）` }
          : m)))
    }, 8000)
  }
  // 離開頁面時立刻補跑還在等的結算：站內換頁（unmount）、關分頁／重新整理／切到背景（pagehide、visibilitychange）都要，免得登錄完馬上關掉就漏掉結算
  useEffect(() => {
    const flush = () => { matchupRefresh.current?.flush() }
    const onHidden = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onHidden); flush() }
  }, [])
  const [existingGameStats, setExistingGameStats] = useState({ battingByTeam: {}, pitchingByTeam: {} })
  const [loadingExistingGameStats, setLoadingExistingGameStats] = useState(false)
  const [existingStatsError, setExistingStatsError] = useState('')

  // Combined stats input
  // 一鍵帶入官網數據：{ data: API 回傳, side: 'away' | 'home' }
  const [cpblImport, setCpblImport] = useState(null)
  const [cpblImporting, setCpblImporting] = useState(false)
  const [scrapeCredits, setScrapeCredits] = useState(null) // {configured, remaining, max} | {error}
  const [statsText, setStatsText] = useState('')
  const [pitchingPreview, setPitchingPreview] = useState([])
  const [battingPreview, setBattingPreview] = useState([])
  const [loading, setLoading] = useState(false)
  const [settlingScores, setSettlingScores] = useState(false)
  const [message, setMessage] = useState({ type: '', text: '' })

  // Entry log - track which teams have been logged
  const [entryLog, setEntryLog] = useState([]) // { game_uuid, team }[]
  const [detectedMinor, setDetectedMinor] = useState(false) // true if "二軍" detected

  // Team name variations for detection (longer variants first for priority matching)
  const teamVariants = {
    '統一獅': ['統一7-ELEVEn獅', '統一7-eleven獅', '統一7-11獅', '統一獅', '統一'],
    '中信兄弟': ['中信兄弟', '兄弟'],
    '樂天桃猿': ['樂天桃猿', '桃猿', '樂天'],
    '富邦悍將': ['富邦悍將', '悍將', '富邦'],
    '味全龍': ['味全龍', '味全'],
    '台鋼雄鷹': ['台鋼雄鷹', '雄鷹', '台鋼']
  }

  const teams = Object.keys(teamVariants)

  // Detect team from text
  const detectTeam = (text) => {
    // Normalize text for matching
    const normalizedText = text.toLowerCase()
    for (const [team, variants] of Object.entries(teamVariants)) {
      for (const variant of variants) {
        // Check both original and lowercase
        if (text.includes(variant) || normalizedText.includes(variant.toLowerCase())) {
          return team
        }
      }
    }
    return null
  }

  const [accessError, setAccessError] = useState(null)

  // Check admin status
  useEffect(() => {
    const checkAdminStatus = async () => {
      try {
        const data = await getUsernameInfo()

        if (!(data?.is_admin ?? data?.isAdmin)) {
          setAccessError({})
          return
        }

        setIsAdmin(true)
      } catch (err) {
        console.error('Failed to check admin status:', err)
        setAccessError({ title: '無法確認權限', text: '暫時無法確認你的管理員身分，請重新整理頁面，或稍後再試。' })
      } finally {
        setCheckingAdmin(false)
      }
    }
    checkAdminStatus()
  }, [router])

  // Fetch all players for name matching
  // Resolve player_id by name + team (handles same-name players)
  const resolvePlayerId = (name, team) => {
    const entries = playerMap[name]
    if (!entries || entries.length === 0) return null
    if (entries.length === 1) return entries[0].player_id
    // Multiple entries: try team match first
    if (team) {
      const match = entries.find(e => e.team === team)
      if (match) return match.player_id
    }
    return entries[0].player_id // fallback to first
  }

  useEffect(() => {
    const fetchPlayers = async () => {
      try {
        // 帶比賽日期：球員的球隊是「那一天」的球隊（轉隊生效日前登錄的比賽，仍算原球隊）
        const res = await fetch(`/api/playerslist${date ? `?date=${date}` : ''}`)
        const data = await res.json()
        if (data.success && data.players) {
          const map = {}
          data.players.forEach(p => {
            if (!map[p.name]) map[p.name] = []
            map[p.name].push({ player_id: p.player_id, team: p.team })
          })
          setPlayerMap(map)
        }
      } catch (err) {
        console.error('Failed to fetch players:', err)
      }
    }
    fetchPlayers()
  }, [date])

  // Fetch ALL games for selected date (both major and minor)
  useEffect(() => {
    const fetchGames = async () => {
      if (!date) return
      setFetchingGames(true)
      try {
        const res = await fetch(`/api/admin/cpbl-schedule?date=${date}`)
        const data = await res.json()
        if (data.success) {
          // Keep ALL games (major + minor)
          setGamesForDate(data.data)
          setSelectedGameUuid('')
          setAwayScore('')
          setHomeScore('')

          // Fetch entry log for this date
          const logRes = await fetch(`/api/admin/stats-entry-log?date=${date}`)
          const logData = await logRes.json()
          if (logData.success) {
            setEntryLog(logData.data || [])
          }
        }
      } catch (err) {
        console.error('Failed to fetch games:', err)
      } finally {
        setFetchingGames(false)
      }
    }
    fetchGames()
  }, [date])

  // When game is selected, pre-fill scores if they exist
  useEffect(() => {
    if (selectedGameUuid) {
      const game = gamesForDate.find(g => g.uuid === selectedGameUuid)
      if (game) {
        setAwayScore(game.away_team_score ?? '')
        setHomeScore(game.home_team_score ?? '')
      }
    }
  }, [selectedGameUuid, gamesForDate])

  // Fetch already-registered stats for selected game
  useEffect(() => {
    const fetchExistingGameStats = async () => {
      if (!selectedGameUuid) {
        setExistingGameStats({ battingByTeam: {}, pitchingByTeam: {} })
        setExistingStatsError('')
        return
      }

      const game = gamesForDate.find(g => g.uuid === selectedGameUuid)
      if (!game) return

      setLoadingExistingGameStats(true)
      setExistingStatsError('')
      try {
        const query = new URLSearchParams({
          date,
          away: game.away,
          home: game.home,
          is_major: String(game.major_game !== false),
        })
        const res = await fetch(`/api/admin/stats-entry/game-registered?${query.toString()}`)
        const data = await res.json()

        if (!res.ok || !data.success) {
          setExistingStatsError(data.error || '讀取該場已登錄數據失敗')
          setExistingGameStats({ battingByTeam: {}, pitchingByTeam: {} })
          return
        }

        setExistingGameStats({
          battingByTeam: data.batting_by_team || {},
          pitchingByTeam: data.pitching_by_team || {},
        })
      } catch (err) {
        setExistingStatsError(errMsg(err, '讀取該場已登錄數據失敗'))
        setExistingGameStats({ battingByTeam: {}, pitchingByTeam: {} })
      } finally {
        setLoadingExistingGameStats(false)
      }
    }

    fetchExistingGameStats()
  }, [selectedGameUuid, gamesForDate, date])

  // Parse innings pitched (e.g., "5" -> 5, "11/3" -> 1.1, "2/3" -> 0.2)
  const parseInnings = (str) => {
    if (str.includes('/')) {
      const [whole, fraction] = str.split('/').map(Number)
      if (!isNaN(whole) && !isNaN(fraction) && fraction === 3) {
        if (whole < 10) {
          return whole === 1 ? 0.1 : whole === 2 ? 0.2 : 0
        } else {
          const intPart = Math.floor(whole / 10)
          const outPart = whole % 10
          return intPart + (outPart === 1 ? 0.1 : outPart === 2 ? 0.2 : 0)
        }
      }
      return 0
    }
    return parseFloat(str) || 0
  }

  // Extract positions from raw position string - clean format (return as comma-separated string)
  const extractPositions = (rawPos) => {
    rawPos = rawPos.replace(/（/g, '(').replace(/）/g, ')')
    const matches = rawPos.match(/[A-Z]+\d*|\d+[A-Z]+/g)
    return matches ? matches.join(', ') : ''
  }

  // Valid pitcher record values
  const validRecords = ['W', 'L', 'HLD', 'SV', 'H', 'S', 'BS', 'WP', 'LP', 'HD']

  // Determine if a line is pitching or batting based on header
  const isPitchingHeader = (line) => {
    return line.includes('投球局數') || line.includes('面對打席') || line.includes('投球數')
  }

  const isBattingHeader = (line) => {
    return line.includes('打數') || line.includes('得分') || line.includes('安打')
  }

  // Parse the combined text for both pitching and batting
  const parseStatsText = (rawText) => {
    if (!rawText.trim()) {
      setPitchingPreview([])
      setBattingPreview([])
      setDetectedTeam('')
      return
    }

    const lines = rawText.split('\n').map(l => l.trim()).filter(l => l)
    if (lines.length === 0) return

    // Detect team from first line
    const firstLine = lines[0]
    const detectedTeamName = detectTeam(firstLine)
    setDetectedTeam(detectedTeamName || '')

    // Detect if minor league from header (contains "二軍")
    const isMinorLeague = firstLine.includes('二軍')
    setDetectedMinor(isMinorLeague)

    // Auto-select matching game (considering major/minor)
    if (detectedTeamName && gamesForDate.length > 0 && !selectedGameUuid) {
      const matchingGame = gamesForDate.find(g => {
        const teamMatch = g.away === detectedTeamName || g.home === detectedTeamName
        const leagueMatch = isMinorLeague ? g.major_game === false : g.major_game !== false
        return teamMatch && leagueMatch
      })
      if (matchingGame) {
        setSelectedGameUuid(matchingGame.uuid)
      }
    }

    // Split into sections by team headers
    let currentType = null // 'pitching' or 'batting'
    const pitchingLines = []
    const battingLines = []

    for (const line of lines) {
      // Check if this is a header line
      if (isPitchingHeader(line)) {
        currentType = 'pitching'
        continue
      } else if (isBattingHeader(line)) {
        currentType = 'batting'
        continue
      }

      // Skip team name lines that aren't data
      if (detectTeam(line) && !line.match(/^\d/)) {
        continue
      }

      if (currentType === 'pitching') {
        pitchingLines.push(line)
      } else if (currentType === 'batting') {
        battingLines.push(line)
      }
    }

    // Parse pitching data
    const pitchingData = pitchingLines.map(line => {
      line = line.replace(/（/g, '(').replace(/）/g, ')')
      const parts = line.split(/\s+/)

      // Skip if not starting with number (sequence)
      if (isNaN(parseInt(parts[0]))) return null

      const sequence = parseInt(parts[0]) || 0
      let name = (parts[1] || '').replace(/[*#◎]/g, '')
      let record = null
      let statStart = 2

      if (parts[2] && /^\(.*\)$/.test(parts[2])) {
        // Handle formats like (W,5-2) or (W) - extract first part before comma
        let rawRecord = parts[2].replace(/[()]/g, '').split(',')[0].toUpperCase()
        // Convert short forms: H -> HLD, S -> SV
        if (rawRecord === 'H') rawRecord = 'HLD'
        if (rawRecord === 'S') rawRecord = 'SV'
        // Only keep valid record values
        record = validRecords.includes(rawRecord) ? rawRecord : null
        statStart = 3
      }

      const stats = parts.slice(statStart).map(p => p.replace(/[()]/g, ''))
      while (stats.length < 17) stats.push('0')

      const toInt = val => parseInt(val) || 0
      const toFloat = val => parseFloat(val) || 0

      return {
        sequence,
        name,
        record,
        position: sequence === 1 ? 'SP' : 'RP',
        innings_pitched: parseInnings(stats[0]),
        batters_faced: toInt(stats[1]),
        pitches_thrown: toInt(stats[2]),
        strikes_thrown: toInt(stats[3]),
        hits_allowed: toInt(stats[4]),
        home_runs_allowed: toInt(stats[5]),
        walks: toInt(stats[6]),
        ibb: toInt(stats[7]),
        hbp: toInt(stats[8]),
        strikeouts: toInt(stats[9]),
        wild_pitches: toInt(stats[10]),
        balks: toInt(stats[11]),
        runs_allowed: toInt(stats[12]),
        earned_runs: toInt(stats[13]),
        errors: toInt(stats[14]),
        era: toFloat(stats[15]),
        whip: toFloat(stats[16]),
        player_id: resolvePlayerId(name, detectedTeamName) || null
      }
    }).filter(p => p !== null)

    // Parse batting data
    const battingData = battingLines.map(line => {
      line = line.replace(/（0）/g, '0').replace(/（/g, '(').replace(/）/g, ')')
      const parts = line.split(/\s+/)

      let name, rawPos, stats

      if (!isNaN(parts[0])) {
        name = (parts[1] || '').replace(/[*#◎]/g, '')
        rawPos = parts[2]
        stats = parts.slice(3)
      } else {
        name = (parts[0] || '').replace(/[*#◎]/g, '')
        rawPos = parts[1]
        stats = parts.slice(2)
      }

      if (!name) return null

      const position = extractPositions(rawPos)

      const toInt = val => parseInt(val) || 0
      const toFloat = val => parseFloat(val) || 0

      return {
        name,
        position,
        at_bats: toInt(stats[0]),
        runs: toInt(stats[1]),
        hits: toInt(stats[2]),
        rbis: toInt(stats[3]),
        doubles: toInt(stats[4]),
        triples: toInt(stats[5]),
        home_runs: toInt(stats[6]),
        double_plays: toInt(stats[7]),
        walks: toInt(stats[8]),
        ibb: toInt(stats[9]),
        hbp: toInt(stats[10]),
        strikeouts: toInt(stats[11]),
        sacrifice_bunts: toInt(stats[12]),
        sacrifice_flies: toInt(stats[13]),
        stolen_bases: toInt(stats[14]),
        caught_stealing: toInt(stats[15]),
        errors: toInt(stats[16]),
        avg: toFloat(stats[17]),
        player_id: resolvePlayerId(name, detectedTeamName) || null
      }
    }).filter(p => p !== null)

    setPitchingPreview(pitchingData)
    setBattingPreview(battingData)
  }

  // Update preview when text changes
  useEffect(() => {
    parseStatsText(statsText)
  }, [statsText, playerMap, gamesForDate])

  // Get is_major from selected game or detected minor league
  const getIsMajor = () => {
    // If detected minor league from header (二軍), always return false
    if (detectedMinor) return false

    // Otherwise check selected game
    if (!selectedGameUuid) return true
    const game = gamesForDate.find(g => g.uuid === selectedGameUuid)
    return game ? game.major_game !== false : true
  }

  // 換了比賽就清掉上一場帶入的狀態
  useEffect(() => { setCpblImport(null) }, [selectedGameUuid])

  const loadScrapeCredits = async () => {
    try {
      const res = await fetch('/api/admin/stats-entry/scrape-credits', { cache: 'no-store' })
      const j = await res.json()
      setScrapeCredits(j.success ? j : { error: j.error || '查詢失敗' })
    } catch (err) {
      setScrapeCredits({ error: errMsg(err) })
    }
  }
  useEffect(() => { loadScrapeCredits() }, [])

  // 一鍵帶入官網數據：向伺服器要這場比賽的官網數據（一律走 Scrape.do 抓進資料庫），
  // 整理成貼上框的格式填進去，並帶入比分。寫入資料庫仍然是下面原本的「預覽 → 登錄」流程。
  const handleCpblImport = async () => {
    if (!selectedGameUuid) {
      setMessage({ type: 'error', text: '請先選擇比賽' })
      return
    }
    setCpblImporting(true)
    setMessage({ type: '', text: '' })
    try {
      const res = await fetch('/api/admin/stats-entry/cpbl-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game_uuid: selectedGameUuid, refresh: true }),
      })
      const data = await res.json()
      if (!data.success) {
        setMessage({ type: 'error', text: `❌ 帶入官網數據失敗：${data.error || '未知錯誤'}` })
        return
      }
      // 預設帶「還沒登錄過的球隊」（客隊優先），兩隊都登錄過就帶客隊
      const logged = new Set(entryLog.filter(l => l.game_uuid === selectedGameUuid).map(l => l.team))
      const side = !logged.has(data.teams.away.team) ? 'away' : !logged.has(data.teams.home.team) ? 'home' : 'away'
      setCpblImport({ data, side })
      setStatsText(data.teams[side].text)
      setAwayScore(String(data.awayScore))
      setHomeScore(String(data.homeScore))
      setMessage({
        type: data.finished ? 'success' : 'error',
        text: data.finished
          ? `✅ 已帶入官網數據（${data.source === 'fetched' ? '剛從官網抓取' : '資料庫既有資料'}）：${data.teams[side].team}，請檢查預覽後登錄`
          : `⚠️ 這場官網顯示「${data.statusText || '尚未結束'}」，目前的數據可能不完整，建議比賽結束後再帶入`,
      })
    } catch (err) {
      setMessage({ type: 'error', text: `❌ 帶入官網數據失敗：${errMsg(err)}` })
    } finally {
      setCpblImporting(false)
      loadScrapeCredits()
    }
  }

  const switchCpblImportSide = (side) => {
    if (!cpblImport) return
    setCpblImport({ ...cpblImport, side })
    setStatsText(cpblImport.data.teams[side].text)
  }

  // Submit all data
  const handleSubmit = async () => {
    if (!statsText.trim()) {
      setMessage({ type: 'error', text: '請貼上數據' })
      return
    }

    if (pitchingPreview.length === 0 && battingPreview.length === 0) {
      setMessage({ type: 'error', text: '無法解析任何數據' })
      return
    }

    if (!selectedGameUuid) {
      setMessage({ type: 'error', text: '請選擇比賽' })
      return
    }

    // Require score input
    if (awayScore === '' || homeScore === '') {
      setMessage({ type: 'error', text: '⚠️ 請輸入該場比分後再登錄' })
      return
    }

    setLoading(true)
    setMessage({ type: '', text: '' })

    const isMajor = getIsMajor()
    let results = []
    let firstError = ''
    // 「這場比賽這一隊登錄過」直接記在數據上（game_uuid、team），不再另外寫登錄紀錄；
    // 偵測不到球隊時不帶這兩欄，這筆數據仍會被當成「那天那一隊」的舊式數據計算
    const gameTag = (detectedTeam && selectedGameUuid) ? { game_uuid: selectedGameUuid, team: detectedTeam } : {}

    try {
      // Insert batting data first
      if (battingPreview.length > 0) {
        const battingRes = await fetch('/api/admin/stats-entry/batting', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            records: battingPreview.map(p => ({
              name: p.name,
              position: p.position,
              at_bats: p.at_bats,
              runs: p.runs,
              hits: p.hits,
              rbis: p.rbis,
              doubles: p.doubles,
              triples: p.triples,
              home_runs: p.home_runs,
              double_plays: p.double_plays,
              walks: p.walks,
              ibb: p.ibb,
              hbp: p.hbp,
              strikeouts: p.strikeouts,
              sacrifice_bunts: p.sacrifice_bunts,
              sacrifice_flies: p.sacrifice_flies,
              stolen_bases: p.stolen_bases,
              caught_stealing: p.caught_stealing,
              errors: p.errors,
              avg: p.avg,
              game_date: date,
              is_major: isMajor,
              player_id: p.player_id,
              ...gameTag
            })),
            table: 'batting_stats'
          })
        })
        const battingData = await battingRes.json()
        if (battingData.success) {
          results.push(`打擊 ${battingPreview.length} 筆`)
        } else {
          firstError = battingData.error || '打擊數據寫入失敗'
        }
      }

      // Insert pitching data
      if (pitchingPreview.length > 0) {
        // complete_game = 1 if only one pitcher, else 0
        const isCompleteGame = pitchingPreview.length === 1 ? 1 : 0

        const pitchingRes = await fetch('/api/admin/stats-entry/pitching', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            records: pitchingPreview.map(p => ({
              name: p.name,
              position: p.position,
              innings_pitched: p.innings_pitched,
              batters_faced: p.batters_faced,
              pitches_thrown: p.pitches_thrown,
              strikes_thrown: p.strikes_thrown,
              hits_allowed: p.hits_allowed,
              home_runs_allowed: p.home_runs_allowed,
              walks: p.walks,
              ibb: p.ibb,
              hbp: p.hbp,
              strikeouts: p.strikeouts,
              wild_pitches: p.wild_pitches,
              balks: p.balks,
              runs_allowed: p.runs_allowed,
              earned_runs: p.earned_runs,
              errors: p.errors,
              era: p.era,
              whip: p.whip,
              game_date: date,
              is_major: isMajor,
              record: p.record,
              complete_game: isCompleteGame,
              player_id: p.player_id,
              ...gameTag
            })),
            table: 'pitching_stats'
          })
        })
        const pitchingData = await pitchingRes.json()
        if (pitchingData.success) {
          results.push(`投手 ${pitchingPreview.length} 筆`)
        } else if (!firstError) {
          firstError = pitchingData.error || '投手數據寫入失敗'
        }
      }

      // Update score if entered
      if (awayScore !== '' || homeScore !== '') {
        const scoreRes = await fetch('/api/admin/cpbl-schedule/score', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uuid: selectedGameUuid,
            away_team_score: awayScore !== '' ? parseInt(awayScore) : null,
            home_team_score: homeScore !== '' ? parseInt(homeScore) : null
          })
        })
        const scoreData = await scoreRes.json()
        if (scoreData.success) {
          results.push('比分已更新')
        }
      }

      if (results.length > 0) {
        const okText = `✅ 成功插入: ${results.join(', ')}`
        setMessage({ type: 'success', text: `${okText}（停止登錄 8 秒後會更新對戰與排名）` })
        // 登錄完成後，結算對戰比分並刷新排名：連續登錄多場時只在「停手 8 秒後」結算一次（不等結果、不阻擋下一場登錄）；
        // 離開頁面時若還有排程會立刻補上，換日那一次由資料庫排程 matchup-rollover 負責，每小時的對戰排程也會當保險補上
        matchupRefreshText.current = okText
        matchupRefresh.current.schedule()
        setStatsText('')
        setPitchingPreview([])
        setBattingPreview([])
        setDetectedTeam('')
        setDetectedMinor(false)

        // Refresh games and entry log
        const gamesRes = await fetch(`/api/admin/cpbl-schedule?date=${date}`)
        const gamesData = await gamesRes.json()
        if (gamesData.success) {
          setGamesForDate(gamesData.data)
        }

        const logRes = await fetch(`/api/admin/stats-entry-log?date=${date}`)
        const logData = await logRes.json()
        if (logData.success) {
          setEntryLog(logData.data || [])
        }
      } else {
        setMessage({ type: 'error', text: `❌ 未能插入任何數據${firstError ? `：${firstError}` : ''}` })
      }
    } catch (err) {
      setMessage({ type: 'error', text: `❌ 錯誤: ${errMsg(err)}` })
    } finally {
      setLoading(false)
    }
  }

  // Standalone score update
  const handleScoreUpdate = async () => {
    if (!selectedGameUuid) {
      setMessage({ type: 'error', text: '請選擇比賽' })
      return
    }

    if (awayScore === '' && homeScore === '') {
      setMessage({ type: 'error', text: '請輸入比分' })
      return
    }

    setScoreUpdating(true)
    try {
      const scoreRes = await fetch('/api/admin/cpbl-schedule/score', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uuid: selectedGameUuid,
          away_team_score: awayScore !== '' ? parseInt(awayScore) : null,
          home_team_score: homeScore !== '' ? parseInt(homeScore) : null
        })
      })
      const scoreData = await scoreRes.json()
      if (scoreData.success) {
        setMessage({ type: 'success', text: '✅ 比分已更新' })

        // Refresh games
        const gamesRes = await fetch(`/api/admin/cpbl-schedule?date=${date}`)
        const gamesData = await gamesRes.json()
        if (gamesData.success) {
          setGamesForDate(gamesData.data)
        }
      } else {
        setMessage({ type: 'error', text: `❌ 錯誤: ${scoreData.error}` })
      }
    } catch (err) {
      setMessage({ type: 'error', text: `❌ 錯誤: ${errMsg(err)}` })
    } finally {
      setScoreUpdating(false)
    }
  }

  // Manually trigger matchup score settlement
  const handleSettleMatchupScores = async () => {
    const confirmed = window.confirm('確定要手動更新對戰比分與排名嗎？（每場數據登錄成功後會自動執行，這是補救用）')
    if (!confirmed) return

    setSettlingScores(true)
    matchupRefresh.current?.cancel() // 手動結算會一併處理，取消排程中的那次
    try {
      const res = await fetch('/api/admin/update-matchup-scores', {
        method: 'POST',
      })
      const data = await res.json()

      if (!res.ok || !data.success) {
        setMessage({ type: 'error', text: `❌ 手動結算失敗: ${data.error || '未知錯誤'}` })
        return
      }

      setMessage({ type: 'success', text: data.standings_refreshed === false ? '✅ 已手動觸發對戰結算（排名需等資料庫執行 20261216 後才會一起刷新）' : '✅ 已手動更新對戰比分與排名' })
    } catch (err) {
      setMessage({ type: 'error', text: `❌ 手動結算失敗: ${errMsg(err)}` })
    } finally {
      setSettlingScores(false)
    }
  }

  const selectedGame = gamesForDate.find(g => g.uuid === selectedGameUuid)

  // Separate games by league
  const majorGames = gamesForDate.filter(g => g.major_game !== false)
  const minorGames = gamesForDate.filter(g => g.major_game === false)

  // Helper to check if a team is logged for a game
  const isTeamLogged = (gameUuid, team) => {
    return entryLog.some(log => log.game_uuid === gameUuid && log.team === team)
  }

  // Get pending teams for display
  const getPendingTeams = () => {
    const pending = []
    gamesForDate.forEach(game => {
      if (!isTeamLogged(game.uuid, game.away)) {
        pending.push({ team: game.away, league: game.major_game !== false ? '一軍' : '二軍', game })
      }
      if (!isTeamLogged(game.uuid, game.home)) {
        pending.push({ team: game.home, league: game.major_game !== false ? '一軍' : '二軍', game })
      }
    })
    return pending
  }

  const pendingTeams = getPendingTeams()

  const existingBattingColumns = [
    { key: 'name', label: 'Name' },
    { key: 'position', label: 'Pos' },
    { key: 'at_bats', label: 'AB' },
    { key: 'runs', label: 'R' },
    { key: 'hits', label: 'H' },
    { key: 'rbis', label: 'RBI' },
    { key: 'doubles', label: '2B' },
    { key: 'triples', label: '3B' },
    { key: 'home_runs', label: 'HR' },
    { key: 'double_plays', label: 'GDP' },
    { key: 'walks', label: 'BB' },
    { key: 'ibb', label: 'IBB' },
    { key: 'hbp', label: 'HBP' },
    { key: 'strikeouts', label: 'K' },
    { key: 'sacrifice_bunts', label: 'SAC' },
    { key: 'sacrifice_flies', label: 'SF' },
    { key: 'stolen_bases', label: 'SB' },
    { key: 'caught_stealing', label: 'CS' },
    { key: 'errors', label: 'E' },
    { key: 'avg', label: 'AVG' },
    { key: 'game_date', label: 'Date' },
    { key: 'is_major', label: 'Major' },
  ]

  const existingPitchingColumns = [
    { key: 'name', label: 'Name' },
    { key: 'position', label: 'Pos' },
    { key: 'record', label: 'Record' },
    { key: 'innings_pitched', label: 'IP' },
    { key: 'batters_faced', label: 'BF' },
    { key: 'pitches_thrown', label: 'P' },
    { key: 'strikes_thrown', label: 'S' },
    { key: 'hits_allowed', label: 'H' },
    { key: 'home_runs_allowed', label: 'HR' },
    { key: 'walks', label: 'BB' },
    { key: 'ibb', label: 'IBB' },
    { key: 'hbp', label: 'HBP' },
    { key: 'strikeouts', label: 'K' },
    { key: 'wild_pitches', label: 'WP' },
    { key: 'balks', label: 'BK' },
    { key: 'runs_allowed', label: 'R' },
    { key: 'earned_runs', label: 'ER' },
    { key: 'errors', label: 'E' },
    { key: 'era', label: 'ERA' },
    { key: 'whip', label: 'WHIP' },
    { key: 'complete_game', label: 'CG' },
    { key: 'game_date', label: 'Date' },
    { key: 'is_major', label: 'Major' },
  ]

  const formatExistingStatValue = (key, value) => {
    if (value === null || value === undefined || value === '') return '-'
    if (key === 'is_major') return value ? 'Y' : 'N'
    // 計算型數據走全站統一格式（src/lib/shared/statDisplayFormat.js）
    if (key === 'avg') return formatStatDisplayValue(value, 'AVG')
    if (key === 'era') return formatStatDisplayValue(value, 'ERA')
    if (key === 'whip') return formatStatDisplayValue(value, 'WHIP')
    return String(value)
  }

  if (accessError) return <AdminAccessDenied {...accessError} />

  if (checkingAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xl text-slate-900 dark:text-white">載入中…</div>
      </div>
    )
  }

  if (!isAdmin) {
    return null
  }

  return (
    <div className="min-h-screen p-8">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="mb-8 bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl p-8 shadow-sm">
          <div className="flex items-center justify-between">
            <h1 className="text-4xl font-black text-slate-900 dark:text-white">
              成績登錄（2026）
            </h1>
            <button
              onClick={() => router.push('/admin')}
              className="px-4 py-2 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-100 dark:hover:bg-white/10 text-slate-900 dark:text-white rounded-lg border border-slate-300 dark:border-slate-500/30 transition-colors"
            >
              ← 回後台
            </button>
          </div>
        </div>

        {/* Message Modal - Centered */}
        {message.text && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
            <div className={`relative max-w-md w-full mx-4 p-8 rounded-2xl shadow-2xl transform animate-bounce-in ${message.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950 border-2 border-emerald-400'
                : 'bg-red-50 dark:bg-red-950 border-2 border-red-400'
              }`}>
              <div className="text-center">
                <div className={`text-6xl mb-4 ${message.type === 'success' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                  {message.type === 'success' ? '✓' : '✗'}
                </div>
                <div className={`text-xl font-bold mb-6 ${message.type === 'success' ? 'text-green-700 dark:text-green-200' : 'text-red-700 dark:text-red-200'}`}>
                  {message.text}
                </div>
                <button
                  onClick={() => setMessage({ type: '', text: '' })}
                  className={`px-6 py-2 rounded-lg font-semibold transition-colors ${message.type === 'success'
                      ? 'bg-green-500 hover:bg-green-600 text-white'
                      : 'bg-red-500 hover:bg-red-600 text-white'
                    }`}
                >
                  確認
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Date Selector */}
        <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl p-6 mb-6 shadow-sm">
          <div className="mb-6">
            <label className="block text-cyan-700 dark:text-cyan-300 text-sm font-semibold mb-2">比賽日期</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full md:w-64 bg-slate-50 dark:bg-slate-800/60 border border-cyan-500/30 text-slate-900 dark:text-white p-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>

          <div className="mb-6">
            <button
              onClick={handleSettleMatchupScores}
              disabled={settlingScores}
              className="px-4 py-2 bg-cyan-600 hover:bg-cyan-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg transition-colors"
            >
              {settlingScores ? '更新中...' : '手動更新對戰與排名'}
            </button>
            <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              呼叫 Supabase Function: run_matchup_refresh()（對戰結算 ＋ 排名刷新）。每場數據登錄成功後會自動在背景執行，這顆是補救用；換日時資料庫排程會自動跑一次。
            </div>
          </div>

          {/* Pending Teams */}
          {pendingTeams.length > 0 && (
            <div className="mb-6 p-4 bg-yellow-900/20 border border-yellow-500/30 rounded-lg">
              <label className="block text-yellow-700 dark:text-yellow-300 text-sm font-semibold mb-2">
                ⚠️ 尚未登錄之球隊 ({pendingTeams.length})
              </label>
              <div className="flex flex-wrap gap-2">
                {pendingTeams.map((item, idx) => (
                  <span key={idx} className="px-2 py-1 bg-yellow-800/30 text-yellow-700 dark:text-yellow-200 text-xs rounded">
                    {item.team} ({item.league})
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Games for Date - All leagues */}
          <div className="mb-6">
            <label className="block text-cyan-700 dark:text-cyan-300 text-sm font-semibold mb-2">
              {date} 當日比賽 {fetchingGames && '(載入中...)'}
            </label>

            {gamesForDate.length === 0 ? (
              <p className="text-slate-500 dark:text-slate-400 text-sm">當日無比賽</p>
            ) : (
              <div className="space-y-4">
                {/* Major League Games */}
                {majorGames.length > 0 && (
                  <div>
                    <div className="text-sm text-sky-600 dark:text-sky-400 font-semibold mb-2">一軍</div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {majorGames.map(game => {
                        const isSelected = selectedGameUuid === game.uuid
                        const hasScore = game.away_team_score !== null && game.home_team_score !== null
                        const isDetectedGame = detectedTeam && (game.away === detectedTeam || game.home === detectedTeam)
                        const awayLogged = isTeamLogged(game.uuid, game.away)
                        const homeLogged = isTeamLogged(game.uuid, game.home)

                        return (
                          <div
                            key={game.uuid}
                            onClick={() => setSelectedGameUuid(isSelected ? '' : game.uuid)}
                            className={`p-3 rounded-lg border cursor-pointer transition-all ${isSelected
                                ? 'bg-cyan-600/30 border-cyan-400'
                                : isDetectedGame
                                  ? 'bg-cyan-600/20 border-sky-400/50 hover:bg-cyan-600/30'
                                  : 'bg-slate-50 dark:bg-slate-800/50 border-slate-300 dark:border-slate-600 hover:border-cyan-400/50'
                              }`}
                          >
                            <div className="flex justify-between items-center text-xs text-slate-500 dark:text-slate-400 mb-1">
                              <span>#{game.game_no}</span>
                              {hasScore && <span className="text-green-600 dark:text-green-400">✓ 已登錄比分</span>}
                            </div>
                            <div className="flex justify-between items-center font-bold text-slate-900 dark:text-white">
                              <span className={`${detectedTeam === game.away ? 'text-yellow-600 dark:text-yellow-400' : ''} ${awayLogged ? 'line-through opacity-50' : ''}`}>
                                {awayLogged && '✓ '}{game.away}
                              </span>
                              <span className="text-slate-500 mx-2">
                                {hasScore ? `${game.away_team_score} - ${game.home_team_score}` : 'vs'}
                              </span>
                              <span className={`${detectedTeam === game.home ? 'text-yellow-600 dark:text-yellow-400' : ''} ${homeLogged ? 'line-through opacity-50' : ''}`}>
                                {game.home}{homeLogged && ' ✓'}
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Minor League Games */}
                {minorGames.length > 0 && (
                  <div>
                    <div className="text-sm text-orange-600 dark:text-orange-400 font-semibold mb-2">二軍</div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {minorGames.map(game => {
                        const isSelected = selectedGameUuid === game.uuid
                        const hasScore = game.away_team_score !== null && game.home_team_score !== null
                        const isDetectedGame = detectedTeam && (game.away === detectedTeam || game.home === detectedTeam)
                        const awayLogged = isTeamLogged(game.uuid, game.away)
                        const homeLogged = isTeamLogged(game.uuid, game.home)

                        return (
                          <div
                            key={game.uuid}
                            onClick={() => setSelectedGameUuid(isSelected ? '' : game.uuid)}
                            className={`p-3 rounded-lg border cursor-pointer transition-all ${isSelected
                                ? 'bg-cyan-600/30 border-cyan-400'
                                : isDetectedGame
                                  ? 'bg-orange-600/20 border-orange-400/50 hover:bg-orange-600/30'
                                  : 'bg-slate-50 dark:bg-slate-800/50 border-slate-300 dark:border-slate-600 hover:border-cyan-400/50'
                              }`}
                          >
                            <div className="flex justify-between items-center text-xs text-slate-500 dark:text-slate-400 mb-1">
                              <span>#{game.game_no}</span>
                              {hasScore && <span className="text-green-600 dark:text-green-400">✓ 已登錄比分</span>}
                            </div>
                            <div className="flex justify-between items-center font-bold text-slate-900 dark:text-white">
                              <span className={`${detectedTeam === game.away ? 'text-yellow-600 dark:text-yellow-400' : ''} ${awayLogged ? 'line-through opacity-50' : ''}`}>
                                {awayLogged && '✓ '}{game.away}
                              </span>
                              <span className="text-slate-500 mx-2">
                                {hasScore ? `${game.away_team_score} - ${game.home_team_score}` : 'vs'}
                              </span>
                              <span className={`${detectedTeam === game.home ? 'text-yellow-600 dark:text-yellow-400' : ''} ${homeLogged ? 'line-through opacity-50' : ''}`}>
                                {game.home}{homeLogged && ' ✓'}
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Score Input */}
          {selectedGame && (
            <div className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-cyan-500/30">
              <label className="block text-cyan-700 dark:text-cyan-300 text-sm font-semibold mb-3">
                比分 - #{selectedGame.game_no} {selectedGame.away} vs {selectedGame.home}
                <span className={`ml-2 text-xs ${selectedGame.major_game !== false ? 'text-sky-600 dark:text-sky-400' : 'text-orange-600 dark:text-orange-400'}`}>
                  ({selectedGame.major_game !== false ? '一軍' : '二軍'})
                </span>
              </label>
              <div className="flex items-center gap-4 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-slate-900 dark:text-white font-bold">{selectedGame.away}</span>
                  <input
                    type="number"
                    min="0"
                    value={awayScore}
                    onChange={(e) => setAwayScore(e.target.value)}
                    placeholder="0"
                    className="w-16 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-500 text-slate-900 dark:text-white text-center p-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                </div>
                <span className="text-slate-500 dark:text-slate-400">-</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={homeScore}
                    onChange={(e) => setHomeScore(e.target.value)}
                    placeholder="0"
                    className="w-16 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-500 text-slate-900 dark:text-white text-center p-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                  <span className="text-slate-900 dark:text-white font-bold">{selectedGame.home}</span>
                </div>
                <button
                  onClick={handleScoreUpdate}
                  disabled={scoreUpdating}
                  className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-lg transition-colors"
                >
                  {scoreUpdating ? '更新中...' : '僅更新比分'}
                </button>
              </div>

              <div className="mt-5 border-t border-slate-300 dark:border-slate-600/50 pt-4">
                <div className="text-sm font-semibold text-cyan-700 dark:text-cyan-300 mb-3">該場已登錄數據</div>

                {loadingExistingGameStats ? (
                  <div className="text-slate-600 dark:text-slate-300 text-sm">載入中...</div>
                ) : existingStatsError ? (
                  <div className="text-red-700 dark:text-red-300 text-sm">{existingStatsError}</div>
                ) : (
                  <div className="space-y-4">
                    {[selectedGame.away, selectedGame.home].map(team => {
                      const battingRows = existingGameStats.battingByTeam?.[team] || []
                      const pitchingRows = existingGameStats.pitchingByTeam?.[team] || []

                      return (
                        <div key={team} className="p-3 bg-slate-50/70 dark:bg-slate-900/40 rounded-lg border border-slate-300 dark:border-slate-600/40">
                          <div className="text-slate-900 dark:text-white font-bold mb-2">{team}</div>

                          <div className="text-xs text-slate-600 dark:text-slate-300 mb-2">
                            打者 {battingRows.length} 筆 / 投手 {pitchingRows.length} 筆
                          </div>

                          {battingRows.length === 0 && pitchingRows.length === 0 ? (
                            <div className="text-xs text-slate-500">尚無已登錄數據</div>
                          ) : (
                            <div className="space-y-3">
                              <div className="overflow-x-auto pb-2" style={{ WebkitOverflowScrolling: 'touch' }}>
                                <div className="text-xs text-cyan-700 dark:text-cyan-300 font-semibold mb-1">打者</div>
                                <table className="text-xs text-slate-700 dark:text-slate-200 min-w-[1800px]">
                                  <thead>
                                    <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-300 dark:border-slate-600/60">
                                      {existingBattingColumns.map(col => (
                                        <th key={`${team}-b-col-${col.key}`} className="py-1 px-2 text-center whitespace-nowrap">{col.label}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {battingRows.map((row, idx) => (
                                      <tr key={`${team}-b-${idx}`} className="border-b border-slate-300 dark:border-slate-700/40">
                                        {existingBattingColumns.map(col => (
                                          <td key={`${team}-b-${idx}-${col.key}`} className="py-1 px-2 text-center whitespace-nowrap">
                                            {formatExistingStatValue(col.key, row[col.key])}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>

                              <div className="overflow-x-auto pb-2" style={{ WebkitOverflowScrolling: 'touch' }}>
                                <div className="text-xs text-sky-700 dark:text-sky-300 font-semibold mb-1">投手</div>
                                <table className="text-xs text-slate-700 dark:text-slate-200 min-w-[2000px]">
                                  <thead>
                                    <tr className="text-slate-500 dark:text-slate-400 border-b border-slate-300 dark:border-slate-600/60">
                                      {existingPitchingColumns.map(col => (
                                        <th key={`${team}-p-col-${col.key}`} className="py-1 px-2 text-center whitespace-nowrap">{col.label}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {pitchingRows.map((row, idx) => (
                                      <tr key={`${team}-p-${idx}`} className="border-b border-slate-300 dark:border-slate-700/40">
                                        {existingPitchingColumns.map(col => (
                                          <td key={`${team}-p-${idx}-${col.key}`} className="py-1 px-2 text-center whitespace-nowrap">
                                            {formatExistingStatValue(col.key, row[col.key])}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Stats Input */}
        <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl p-6 mb-6 shadow-sm">
          {/* Detected Team */}
          {detectedTeam && (
            <div className="mb-4 p-3 bg-yellow-900/30 border border-yellow-500/50 rounded-lg">
              <span className="text-yellow-700 dark:text-yellow-300 text-sm">
                偵測到隊伍: <strong>{detectedTeam}</strong>
                <span className={`ml-2 ${detectedMinor ? 'text-orange-600 dark:text-orange-400' : 'text-sky-600 dark:text-sky-400'}`}>
                  ({detectedMinor ? '二軍' : '一軍'})
                </span>
              </span>
            </div>
          )}

          {/* 一鍵帶入官網數據 */}
          <div className="mb-4 rounded-lg border border-cyan-500/30 bg-cyan-50/60 p-3 dark:bg-cyan-500/5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => handleCpblImport()}
                disabled={!selectedGameUuid || cpblImporting}
                className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
              >
                {cpblImporting ? '向官網抓取中…（Scrape.do，約 10～20 秒）' : '⬇ 一鍵帶入官網數據'}
              </button>
              {!selectedGameUuid && <span className="text-xs text-slate-500 dark:text-slate-400">先在上方選擇比賽</span>}
              {scrapeCredits && (
                <span className="ml-auto text-xs text-slate-500 dark:text-slate-400" title="Scrape.do 本月剩餘額度（查詢不扣額度）">
                  Scrape.do 剩餘額度：
                  {scrapeCredits.error ? <span className="text-red-500">查詢失敗</span>
                    : !scrapeCredits.configured ? '未設定'
                    : <b className={`font-black ${scrapeCredits.remaining < 100 ? 'text-red-500' : 'text-slate-800 dark:text-slate-100'}`}>{scrapeCredits.remaining?.toLocaleString()}{scrapeCredits.max ? ` / ${scrapeCredits.max.toLocaleString()}` : ''}</b>}
                </span>
              )}
              {cpblImport && (
                <>
                  <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600" role="group" aria-label="帶入哪一隊">
                    {['away', 'home'].map((sd) => (
                      <button
                        key={sd}
                        onClick={() => switchCpblImportSide(sd)}
                        className={`px-3 py-1.5 text-xs font-bold transition-colors ${cpblImport.side === sd ? 'bg-cyan-600 text-white dark:bg-cyan-500 dark:text-slate-950' : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'}`}
                      >
                        {sd === 'away' ? '客隊' : '主隊'}：{cpblImport.data.teams[sd].team}
                        {entryLog.some(l => l.game_uuid === selectedGameUuid && l.team === cpblImport.data.teams[sd].team) ? ' ✓' : ''}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs text-slate-600 dark:text-slate-300">
                    打者 {cpblImport.data.teams[cpblImport.side].batters}、投手 {cpblImport.data.teams[cpblImport.side].pitchers}
                    {' ・ '}{cpblImport.data.finished ? '比賽已結束' : `進行中（${cpblImport.data.statusText || '尚未結束'}）`}
                  </span>
                </>
              )}
            </div>
            <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              會把官網的打擊與投球數據填進下面的貼上框（客隊、主隊各登錄一次），並帶入比分；檢查預覽沒問題後再按登錄。
            </div>
          </div>

          {/* Textarea */}
          <div className="mb-6">
            <label className="block text-cyan-700 dark:text-cyan-300 text-sm font-semibold mb-2">
              貼上數據 (投手+打者一起貼，包含標題列)
            </label>
            <textarea
              value={statsText}
              onChange={(e) => setStatsText(e.target.value)}
              placeholder={`範例 (打者和投手數據一起貼入):
              
統一7-ELEVEn獅	打數	得分	安打	打點 ...
1 林佳緯 CF	5	0	0	0 ...
2 朱迦恩 LF	5	2	1	0 ...
...
統一7-ELEVEn獅	投球局數	面對打席	投球數 ...
1 蒙德茲	6	27	101 ...`}
              rows={12}
              className="w-full bg-slate-50 dark:bg-slate-800/60 border border-cyan-500/30 text-slate-900 dark:text-white p-4 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500 font-mono text-sm"
            />
          </div>

          {/* Submit Button */}
          <button
            onClick={handleSubmit}
            disabled={loading || (pitchingPreview.length === 0 && battingPreview.length === 0)}
            className="w-full bg-cyan-600 hover:bg-cyan-500 dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950 shadow-lg shadow-cyan-500/20 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-3 px-6 rounded-lg transition-all shadow-lg"
          >
            {loading ? '登錄中…' : `登錄 ${battingPreview.length} 打者 + ${pitchingPreview.length} 投手`}
          </button>
        </div>

        {/* Preview Tables */}
        {battingPreview.length > 0 && (
          <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl p-6 mb-6 shadow-sm overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-4">打者 Preview ({battingPreview.length} records)</h2>
            <table className="text-sm text-slate-900 dark:text-white min-w-[1800px]">
              <thead>
                <tr className="border-b border-cyan-500/30">
                  <th className="p-2 text-left">Name</th>
                  <th className="p-2 text-left">Pos</th>
                  <th className="p-2 text-center">AB</th>
                  <th className="p-2 text-center">R</th>
                  <th className="p-2 text-center">H</th>
                  <th className="p-2 text-center">RBI</th>
                  <th className="p-2 text-center">2B</th>
                  <th className="p-2 text-center">3B</th>
                  <th className="p-2 text-center">HR</th>
                  <th className="p-2 text-center">GDP</th>
                  <th className="p-2 text-center">BB</th>
                  <th className="p-2 text-center">IBB</th>
                  <th className="p-2 text-center">HBP</th>
                  <th className="p-2 text-center">K</th>
                  <th className="p-2 text-center">SAC</th>
                  <th className="p-2 text-center">SF</th>
                  <th className="p-2 text-center">SB</th>
                  <th className="p-2 text-center">CS</th>
                  <th className="p-2 text-center">E</th>
                  <th className="p-2 text-center">AVG</th>
                  <th className="p-2 text-center">ID</th>
                </tr>
              </thead>
              <tbody>
                {battingPreview.map((p, idx) => (
                  <tr key={idx} className="border-b border-cyan-500/20 hover:bg-cyan-500/10">
                    <td className="p-2 font-semibold">{p.name}</td>
                    <td className="p-2 text-xs">{p.position || '-'}</td>
                    <td className="p-2 text-center">{p.at_bats}</td>
                    <td className="p-2 text-center">{p.runs}</td>
                    <td className="p-2 text-center">{p.hits}</td>
                    <td className="p-2 text-center">{p.rbis}</td>
                    <td className="p-2 text-center">{p.doubles}</td>
                    <td className="p-2 text-center">{p.triples}</td>
                    <td className="p-2 text-center">{p.home_runs}</td>
                    <td className="p-2 text-center">{p.double_plays}</td>
                    <td className="p-2 text-center">{p.walks}</td>
                    <td className="p-2 text-center">{p.ibb}</td>
                    <td className="p-2 text-center">{p.hbp}</td>
                    <td className="p-2 text-center">{p.strikeouts}</td>
                    <td className="p-2 text-center">{p.sacrifice_bunts}</td>
                    <td className="p-2 text-center">{p.sacrifice_flies}</td>
                    <td className="p-2 text-center">{p.stolen_bases}</td>
                    <td className="p-2 text-center">{p.caught_stealing}</td>
                    <td className="p-2 text-center">{p.errors}</td>
                    <td className="p-2 text-center">{formatStatDisplayValue(p.avg, 'AVG')}</td>
                    <td className={`p-2 text-center text-xs ${p.player_id ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                      {p.player_id ? '✓' : '✗'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pitchingPreview.length > 0 && (
          <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-4">投手 Preview ({pitchingPreview.length} records)</h2>
            <table className="text-sm text-slate-900 dark:text-white min-w-[1900px]">
              <thead>
                <tr className="border-b border-cyan-500/30">
                  <th className="p-2 text-left">Name</th>
                  <th className="p-2 text-center">Pos</th>
                  <th className="p-2 text-center">Record</th>
                  <th className="p-2 text-center">IP</th>
                  <th className="p-2 text-center">BF</th>
                  <th className="p-2 text-center">P</th>
                  <th className="p-2 text-center">S</th>
                  <th className="p-2 text-center">H</th>
                  <th className="p-2 text-center">HR</th>
                  <th className="p-2 text-center">BB</th>
                  <th className="p-2 text-center">IBB</th>
                  <th className="p-2 text-center">HBP</th>
                  <th className="p-2 text-center">K</th>
                  <th className="p-2 text-center">WP</th>
                  <th className="p-2 text-center">BK</th>
                  <th className="p-2 text-center">R</th>
                  <th className="p-2 text-center">ER</th>
                  <th className="p-2 text-center">E</th>
                  <th className="p-2 text-center">ERA</th>
                  <th className="p-2 text-center">WHIP</th>
                  <th className="p-2 text-center">ID</th>
                </tr>
              </thead>
              <tbody>
                {pitchingPreview.map((p, idx) => (
                  <tr key={idx} className="border-b border-cyan-500/20 hover:bg-cyan-500/10">
                    <td className="p-2 font-semibold">{p.name}</td>
                    <td className="p-2 text-center text-xs">{p.position}</td>
                    <td className="p-2 text-center text-xs">{p.record || '-'}</td>
                    <td className="p-2 text-center">{p.innings_pitched}</td>
                    <td className="p-2 text-center">{p.batters_faced}</td>
                    <td className="p-2 text-center">{p.pitches_thrown}</td>
                    <td className="p-2 text-center">{p.strikes_thrown}</td>
                    <td className="p-2 text-center">{p.hits_allowed}</td>
                    <td className="p-2 text-center">{p.home_runs_allowed}</td>
                    <td className="p-2 text-center">{p.walks}</td>
                    <td className="p-2 text-center">{p.ibb}</td>
                    <td className="p-2 text-center">{p.hbp}</td>
                    <td className="p-2 text-center">{p.strikeouts}</td>
                    <td className="p-2 text-center">{p.wild_pitches}</td>
                    <td className="p-2 text-center">{p.balks}</td>
                    <td className="p-2 text-center">{p.runs_allowed}</td>
                    <td className="p-2 text-center">{p.earned_runs}</td>
                    <td className="p-2 text-center">{p.errors}</td>
                    <td className="p-2 text-center">{formatStatDisplayValue(p.era, 'ERA')}</td>
                    <td className="p-2 text-center">{formatStatDisplayValue(p.whip, 'WHIP')}</td>
                    <td className={`p-2 text-center text-xs ${p.player_id ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                      {p.player_id ? '✓' : '✗'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
