import 'server-only'
import { ApiError } from '@/lib/shared/apiError'
import { dateRangeError } from '@/lib/shared/queryInput'
import { cleanPlayerName, formatIpFromOuts, era, whip } from '@/lib/shared/derivedStats'
import { viewerSeesTestData } from '@/lib/server/testData'
import { clearPlayersListCache } from '@/lib/server/loaders/playersList'
import * as repo from './repo'

// 球員資料：頭像英文姓、新增球員、區間成績彙總。

export async function getEnglishLastNames() {
  const { data, error } = await repo.listEnglishLastNames()
  if (error) throw error
  const names = {}
  for (const row of data || []) names[row.player_id] = row.english_last_name
  return names
}

export async function addPlayer({ Name, Team, 原名, pitch_side, identity, B_or_P, Available, add_date }) {
  if (!Name || !B_or_P) throw new ApiError(400, 'Name 與 B_or_P 為必填')
  // 取得目前最大 Player_no
  const { data: maxData, error: maxErr } = await repo.findMaxPlayerNo()
  if (maxErr) throw new Error('查詢 Player_no 失敗: ' + maxErr.message)
  const nextPlayerNo = (maxData?.Player_no || 0) + 1
  const { error: insertErr } = await repo.insertPlayer({
    Player_no: nextPlayerNo,
    Name,
    Team: Team || null,
    原名: 原名 || null,
    pitch_side: pitch_side || null,
    identity: identity || null,
    B_or_P,
    Available: Available ?? 'V', // 預設 V
    add_date: add_date || new Date().toISOString().slice(0, 10),
  })
  if (insertErr) throw new Error('新增球員失敗: ' + insertErr.message)
  clearPlayersListCache()
  return nextPlayerNo
}

// 區間成績彙總（陣列，每位 Available 球員一列）。這支不用登入：日期範圍要有上限，不然一個請求就能掃整張成績表。
export async function summarizeStats({ type, from, to } = {}) {
  if (!type || !from || !to) throw new ApiError(400, '缺少必要參數')
  if (type !== 'batter' && type !== 'pitcher') throw new ApiError(400, 'type 必須是 batter 或 pitcher')
  const rangeError = dateRangeError(from, to)
  if (rangeError) throw new ApiError(400, rangeError)

  // 撈 playerslist
  const playerList = await repo.listAvailablePlayerNames()

  const filteredPlayers = (playerList || []).filter(p =>
    (p.B_or_P || '').toLowerCase() === (type === 'batter' ? 'batter' : 'pitcher')
  )

  if (filteredPlayers.length === 0) {
    throw new ApiError(400, '找不到符合類型的球員')
  }


  // 用分頁方式撈成績表
  const statsData = await repo.listMajorStats(
    type === 'batter' ? 'batting_stats' : 'pitching_stats',
    from,
    to,
    !(await viewerSeesTestData())
  )

  // 整理 statsData，每一筆加上 cleanName
  const cleanStats = (statsData || []).map(row => ({
    ...row,
    cleanName: cleanPlayerName(row.name || row.player_name)
  }))

  // 依名字分組一次（原本每位球員都 filter 整張表，O(球員數 × 列數)）
  const statsByName = new Map()
  for (const row of cleanStats) {
    if (!statsByName.has(row.cleanName)) statsByName.set(row.cleanName, [])
    statsByName.get(row.cleanName).push(row)
  }

  const result = []

  // 一個一個 player 跑
  for (const player of filteredPlayers) {
    const rawName = player.Name
    const playerCleanName = cleanPlayerName(rawName)
    const playerRows = statsByName.get(playerCleanName) || []

    if (playerRows.length === 0) {
      result.push(type === 'batter'
        ? { name: rawName, AB: 0, R: 0, H: 0, HR: 0, RBI: 0, SB: 0, K: 0, GIDP: 0, XBH: 0, TB: 0, BB: 0, HBP: 0, SF: 0, AVG: "0.000", OPS: "0.000" }
        : { name: rawName, W: 0, L: 0, HLD: 0, SV: 0, H: 0, ER: 0, K: 0, BB: 0, QS: 0, IP: "0.0", ERA: "0.00", WHIP: "0.00" }
      )
      continue
    }

    if (type === 'batter') {
      let AB = 0, R = 0, H = 0, HR = 0, RBI = 0, SB = 0, K = 0, GIDP = 0, XBH = 0, TB = 0, BB = 0, HBP = 0, SF = 0
      for (const row of playerRows) {
        AB += row.at_bats || 0
        R += row.runs || 0
        H += row.hits || 0
        HR += row.home_runs || 0
        RBI += row.rbis || 0
        SB += row.stolen_bases || 0
        K += row.strikeouts || 0
        GIDP += row.double_plays || 0
        XBH += (row.doubles || 0) + (row.triples || 0) + (row.home_runs || 0)
        TB += (row.hits - row.doubles - row.triples - row.home_runs || 0)
          + (row.doubles || 0) * 2 + (row.triples || 0) * 3 + (row.home_runs || 0) * 4
        BB += row.walks || 0
        HBP += row.hit_by_pitch || 0
        SF += row.sacrifice_flies || 0
      }
      const OBP_den = AB + BB + HBP + SF
      const OBP = OBP_den ? (H + BB + HBP) / OBP_den : 0
      const SLG = AB ? TB / AB : 0
      const AVG = AB ? H / AB : 0
      result.push({
        name: rawName, AB, R, H, HR, RBI, SB, K, GIDP, XBH, TB, BB, HBP, SF,
        AVG: AVG.toFixed(3),
        OPS: (OBP + SLG).toFixed(3)
      })
    } else {
      let W = 0, L = 0, HLD = 0, SV = 0, H = 0, ER = 0, K = 0, BB = 0, QS = 0, OUT = 0
      for (const row of playerRows) {
        const rawIP = row.innings_pitched || 0
        const outs = Math.floor(rawIP) * 3 + Math.round((rawIP % 1) * 10)
        OUT += outs
        H += row.hits_allowed || 0
        ER += row.earned_runs || 0
        K += row.strikeouts || 0
        BB += row.walks || 0
        if (row.record === 'W') W++
        if (row.record === 'L') L++
        if (row.record === 'H') HLD++
        if (row.record === 'S') SV++
        if (rawIP >= 6 && row.earned_runs <= 3) QS++
      }
      const ERA = era(ER, OUT, { text: true })
      const WHIP = whip(BB, H, OUT, { text: true })

      result.push({
        name: rawName, W, L, HLD, SV, H, ER, K, BB, QS,
        IP: formatIpFromOuts(OUT),
        OUT, // 新增 OUT 欄位
        ERA: ERA,
        WHIP: WHIP
      })
    }
  }
  return result
}
