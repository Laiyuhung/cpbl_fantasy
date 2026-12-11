import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'
import { loadBoxscoreRows } from '@/lib/boxscoreRows'
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights, calculateFantasyPoints } from '@/lib/fantasyPoints'
import { friendlyError } from '@/lib/apiError'
import { viewerSeesTestData, withoutSimStats, withoutSimSchedule } from '@/lib/testData'

const getTaiwanToday = () => {
  const now = new Date()
  const taiwanOffset = 8 * 60 * 60 * 1000
  const taiwanTime = new Date(now.getTime() + (now.getTimezoneOffset() * 60 * 1000) + taiwanOffset)
  return taiwanTime.toISOString().split('T')[0]
}

function cleanName(name) {
  return (name || '').replace(/[#◎＊*]/g, '').trim()
}
function formatIP(outs) {
  const fullInnings = Math.floor(outs / 3)
  const remainder = outs % 3
  return `${fullInnings}.${remainder}`
}

function ratioOrInf(numerator, denominator, decimals = 2) {
  if (denominator > 0) {
    return Number((numerator / denominator).toFixed(decimals))
  }
  return numerator > 0 ? 'INF' : 0
}

export async function POST(req) {
  try {
    const { date, league_id: leagueId, source } = await req.json()
    const targetDate = date || getTaiwanToday()
    // source = 'boxscore'：改用爬官網的逐局資料（cpbl_game_boxscores）；其餘用登錄好的 pitching_stats
    let rawData = null
    if (source === 'boxscore') {
      rawData = (await loadBoxscoreRows(targetDate)).pitching
    } else {
      let q = supabase
        .from('pitching_stats')
        .select('*')
        .eq('is_major', true)
        .eq('game_date', targetDate)
      if (!(await viewerSeesTestData(leagueId))) q = withoutSimStats(q) // 模擬賽季的假成績只有測試聯盟與管理員看得到
      const { data, error } = await q
      if (error) {
        return NextResponse.json({ error: friendlyError(error) }, { status: 500 })
      }
      rawData = data
    }
    const playerMap = new Map()
    for (const row of (rawData || [])) {
      const playerName = cleanName(row.name)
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
        ip: formatIP(p.out),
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
      const { data: leagueSettings } = await supabase
        .from('league_settings')
        .select('scoring_type, pitcher_stat_categories')
        .eq('league_id', leagueId)
        .single()

      if (leagueSettings?.scoring_type === FANTASY_POINTS_SCORING_TYPE) {
        const { data: weightRows } = await supabase
          .from('league_stat_category_weights')
          .select('category_type, category_name, weight')
          .eq('league_id', leagueId)
          .eq('category_type', 'pitcher')

        const categoryWeights = buildCategoryWeights(weightRows)
        const pitcherCategories = Array.isArray(leagueSettings.pitcher_stat_categories)
          ? leagueSettings.pitcher_stat_categories
          : []

        results.forEach((row) => {
          row.fp = calculateFantasyPoints(row, pitcherCategories, categoryWeights.pitcher)
        })
      }
    }

    return NextResponse.json(results)
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) || String(err) }, { status: 500 })
  }
}

