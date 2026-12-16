import 'server-only'
import { cleanPlayerName, formatIpFromOuts, ratio } from '@/lib/shared/derivedStats'
import { calculateFantasyPoints } from '@/lib/shared/fantasyPoints'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import { viewerSeesTestData } from '@/lib/server/testData'
import { loadBoxscoreRows } from '@/lib/server/boxscoreRows'
import * as repo from './repo'

// 某一天的打者／投手成績（/api/playerStats/daily-batting、daily-pitching）：依球員名字彙總，回傳陣列。
// source = 'boxscore'：改用爬官網的逐局資料（cpbl_game_boxscores）；其餘用登錄好的 batting_stats／pitching_stats。
// leagueId 是 Fantasy Points 計分的聯盟時，每列多一個 fp。
// 這兩支的計算比較長，從 service.js 分出來放；對外一樣只經過 index.js。

const ratioOrInf = (numerator, denominator, decimals = 2) => ratio(numerator, denominator, { decimals })

// 當天的原始成績列；資料庫錯誤 → 500（訊息經 friendlyError，和原本 route 相同）
async function rawRows(kind, targetDate, leagueId, source) {
  if (source === 'boxscore') return (await loadBoxscoreRows(targetDate))[kind]
  const hideSim = !(await viewerSeesTestData(leagueId)) // 模擬賽季的假成績只有測試聯盟與管理員看得到
  const { data, error } = await repo.listMajorStatsOn(kind === 'batting' ? 'batting_stats' : 'pitching_stats', targetDate, hideSim)
  if (error) throw new ApiError(500, friendlyError(error))
  return data
}

export async function getDailyBatting({ date, leagueId, source } = {}) {
  const targetDate = date || taiwanToday()
  const rawData = await rawRows('batting', targetDate, leagueId, source)
  const playerMap = new Map()
  for (const row of (rawData || [])) {
    const playerName = cleanPlayerName(row.name)
    if (!playerName) continue
    const playerId = row.player_id || null
    if (!playerMap.has(playerName)) {
      playerMap.set(playerName, {
        player_id: playerId,
        player_name: playerName,
        time_window: targetDate,
        r: 0, hr: 0, rbi: 0, sb: 0, cs: 0, k: 0, avg: 0, '1b': 0, '2b': 0, '3b': 0, ab: 0, bb: 0, cyc: 0, gidp: 0, gp: 0, h: 0, hbp: 0, obp: 0, ops: 0, pa: 0, sf: 0, sh: 0, slg: 0, tb: 0, xbh: 0
      })
    }
    const p = playerMap.get(playerName)
    p.gp += 1
    p.ab += row.at_bats || 0
    p.r += row.runs || 0
    p.h += row.hits || 0
    p['2b'] += row.doubles || 0
    p['3b'] += row.triples || 0
    p.hr += row.home_runs || 0
    p.rbi += row.rbis || 0
    p.k += row.strikeouts || 0
    p.bb += row.walks || 0
    p.hbp += row.hbp || row.hit_by_pitch || 0
    p.sh += row.sacrifice_bunts || 0
    p.sf += row.sacrifice_flies || 0
    p.sb += row.stolen_bases || 0
    p.cs += row.caught_stealing || 0
    p.gidp += row.double_plays || 0
    // 計算 1b, xbh, tb
    p['1b'] += Math.max(0, (row.hits || 0) - (row.doubles || 0) - (row.triples || 0) - (row.home_runs || 0))
    p.xbh += (row.doubles || 0) + (row.triples || 0) + (row.home_runs || 0)
    p.tb += p['1b'] + (p['2b'] * 2) + (p['3b'] * 3) + (p.hr * 4)
    // PA
    p.pa += p.ab + p.bb + p.hbp + p.sf + p.sh
    // AVG, OBP, SLG, OPS
    p.avg = p.ab ? Number((p.h / p.ab).toFixed(3)) : 0
    const obpDen = p.ab + p.bb + p.hbp + p.sf
    p.obp = obpDen ? Number(((p.h + p.bb + p.hbp) / obpDen).toFixed(3)) : 0
    p.slg = p.ab ? Number((p.tb / p.ab).toFixed(3)) : 0
    p.ops = Number((p.obp + p.slg).toFixed(3))
    // CYC: 單場有1b,2b,3b,hr各>=1才算
    p.cyc = (p['1b'] >= 1 && p['2b'] >= 1 && p['3b'] >= 1 && p.hr >= 1) ? 1 : 0
  }
  const results = []
  for (const [_, p] of playerMap.entries()) {
    results.push(p)
  }


  if (leagueId) {
    const { isFantasyPoints, batterCategories, categoryWeights } = await repo.leagueScoring(leagueId)
    if (isFantasyPoints) {
      results.forEach((row) => {
        row.fp = calculateFantasyPoints(row, batterCategories, categoryWeights.batter)
      })
    }
  }
  return results
}

export async function getDailyPitching({ date, leagueId, source } = {}) {
  const targetDate = date || taiwanToday()
  const rawData = await rawRows('pitching', targetDate, leagueId, source)
  const playerMap = new Map()
  for (const row of (rawData || [])) {
    const playerName = cleanPlayerName(row.name)
    if (!playerName) continue
    const playerId = row.player_id || null
    if (!playerMap.has(playerName)) {
      playerMap.set(playerName, {
        player_id: playerId,
        player_name: playerName,
        time_window: targetDate,
        app: 0, gs: 0, rapp: 0, ip: 0, out: 0, tbf: 0, pc: 0, w: 0, l: 0, hld: 0, sv: 0, 'sv+hld': 0, rw: 0, rl: 0, h: 0, hr: 0, k: 0, bb: 0, ibb: 0, hbp: 0, ra: 0, er: 0, qs: 0, cg: 0, sho: 0, pg: 0, nh: 0, era: 0, whip: 0, 'win%': 0, 'k/9': 0, 'bb/9': 0, 'k/bb': 0, 'h/9': 0, obpa: 0
      })
    }
    const p = playerMap.get(playerName)
    const isStarter = row.position === 'SP'
    const isReliever = row.position === 'RP' || row.position === 'MR' || row.position === 'CL'
    const isWin = row.record === 'W'
    const isLoss = row.record === 'L'
    // IP/OUT
    const rawIP = row.innings_pitched || 0
    const outs = Math.floor(rawIP) * 3 + Math.round((rawIP % 1) * 10)
    p.app += 1
    p.gs += isStarter ? 1 : 0
    p.rapp += isReliever ? 1 : 0
    p.ip += rawIP
    p.out += outs
    p.tbf += row.batters_faced || 0
    p.pc += row.pitches_thrown || 0
    // 勝敗
    if (isWin) p.w++
    if (isLoss) p.l++
    if (row.record === 'HLD') p.hld++
    if (row.record === 'SV') p.sv++
    if (isWin && isReliever) p.rw++
    if (isLoss && isReliever) p.rl++
    p['sv+hld'] = p.sv + p.hld
    // 安打
    p.h += row.hits_allowed || 0
    p.hr += row.home_runs_allowed || 0
    p.k += row.strikeouts || 0
    p.bb += row.walks || 0
    p.ibb += row.ibb || 0
    p.hbp += row.hbp || 0
    p.ra += row.runs_allowed || 0
    p.er += row.earned_runs || 0
    // 品質
    if (rawIP >= 6 && (row.earned_runs || 0) <= 3) p.qs++
    const isCG = row.complete_game === 1
    if (isCG) {
      p.cg++
      if ((row.runs_allowed || 0) === 0) p.sho++
      if ((row.hits_allowed || 0) === 0) {
        p.nh++
        if ((row.walks || 0) === 0 && (row.hbp || 0) === 0) p.pg++
      }
    }
  }
  const results = []
  for (const [_, p] of playerMap.entries()) {
    // Rate stats
    const ip_raw = p.out / 3
    p.era = ratioOrInf(9 * p.er, ip_raw, 2)
    p.whip = ratioOrInf(p.bb + p.h, ip_raw, 2)
    p['win%'] = (p.w + p.l) > 0 ? Number((p.w / (p.w + p.l)).toFixed(3)) : 0
    p['k/9'] = ratioOrInf(9 * p.k, ip_raw, 2)
    p['bb/9'] = ratioOrInf(9 * p.bb, ip_raw, 2)
    p['k/bb'] = ratioOrInf(p.k, p.bb, 2)
    p['h/9'] = ratioOrInf(9 * p.h, ip_raw, 2)
    p.obpa = p.tbf > 0 ? Number(((p.h + p.bb + p.hbp) / p.tbf).toFixed(3)) : 0
    results.push({
      player_id: p.player_id,
      player_name: p.player_name,
      time_window: p.time_window,
      app: p.app,
      gs: p.gs,
      rapp: p.rapp,
      ip: formatIpFromOuts(p.out),
      out: p.out,
      tbf: p.tbf,
      pc: p.pc,
      w: p.w,
      l: p.l,
      hld: p.hld,
      sv: p.sv,
      'sv+hld': p['sv+hld'],
      rw: p.rw,
      rl: p.rl,
      h: p.h,
      hr: p.hr,
      k: p.k,
      bb: p.bb,
      ibb: p.ibb,
      hbp: p.hbp,
      ra: p.ra,
      er: p.er,
      qs: p.qs,
      cg: p.cg,
      sho: p.sho,
      pg: p.pg,
      nh: p.nh,
      era: p.era,
      whip: p.whip,
      'win%': p['win%'],
      'k/9': p['k/9'],
      'bb/9': p['bb/9'],
      'k/bb': p['k/bb'],
      'h/9': p['h/9'],
      obpa: p.obpa
    })
  }


  if (leagueId) {
    const { isFantasyPoints, pitcherCategories, categoryWeights } = await repo.leagueScoring(leagueId)
    if (isFantasyPoints) {
      results.forEach((row) => {
        row.fp = calculateFantasyPoints(row, pitcherCategories, categoryWeights.pitcher)
      })
    }
  }
  return results
}
