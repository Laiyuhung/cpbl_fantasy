import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/auth'
import supabase from '@/lib/supabaseServer'
import { addTaiwanDays, getTaiwanDateString } from '@/lib/taiwanDate'
import { cleanOriginalName, resolvePlayerNames, cleanEnglishLastName, englishLastNameError } from '@/lib/playerNames'
import { friendlyError } from '@/lib/apiError'
import { parseWaiverDays } from '@/lib/waiverDays'

// 验证管理员权限
async function checkAdmin(userId) {
  const { data, error } = await supabase
    .from('admin')
    .select('manager_id')
    .eq('manager_id', userId)
    .single()

  return !error && data
}

// GET - 获取所有球员
export async function GET(req) {
  try {
    const userId = await getSessionUserId()

    if (!userId || !(await checkAdmin(userId))) {
      return NextResponse.json({ error: '沒有權限或尚未登入' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const search = searchParams.get('search')?.trim()
    const team = searchParams.get('team')
    const type = searchParams.get('type') // batter_or_pitcher
    const identity = searchParams.get('identity')
    const available = searchParams.get('available')
    const sortBy = searchParams.get('sortBy') || 'add_date'

    let query = supabase
      .from('player_list')
      .select('*')
      .limit(1000) // 球員總數已超過 500（約 510），舊的 500 上限會把 add_date 最早的幾位截掉；Supabase 單次上限即 1000

    // 只在搜尋字串至少 1 個字元時才進行搜尋
    if (search && search.length > 0) {
      query = query.or(`name.ilike.%${search}%,original_name.ilike.%${search}%,english_last_name.ilike.%${search}%`)
    }
    if (team) {
      query = query.eq('team', team)
    }
    if (type) {
      query = query.eq('batter_or_pitcher', type)
    }
    if (identity) {
      query = query.eq('identity', identity)
    }
    if (available) {
      query = query.eq('available', available === 'true')
    }

    // 排序邏輯
    switch (sortBy) {
      case 'add_date':
        query = query.order('add_date', { ascending: false })
        break
      case 'add_date_asc':
        query = query.order('add_date', { ascending: true })
        break
      case 'name':
        query = query.order('name', { ascending: true })
        break
      case 'name_desc':
        query = query.order('name', { ascending: false })
        break
      case 'team':
        query = query.order('team', { ascending: true }).order('name', { ascending: true })
        break
      default:
        query = query.order('add_date', { ascending: false })
    }

    const { data, error } = await query

    if (error) {
      return NextResponse.json({ error: friendlyError(error, undefined, true) }, { status: 500 })
    }

    // 尚未生效的轉隊（生效日在今天之後）：列表上顯示「→ 新球隊（幾月幾日起）」
    const pending = {}
    try {
      const { data: future } = await supabase
        .from('player_team_history')
        .select('player_id, team, start_date')
        .gt('start_date', getTaiwanDateString(new Date()))
        .order('start_date', { ascending: true })
      for (const r of future || []) (pending[r.player_id] ||= []).push({ team: r.team, start_date: r.start_date })
    } catch (e) { /* 還沒建轉隊紀錄表就略過 */ }
    const players = (data || []).map((p) => (pending[p.player_id] ? { ...p, pending_transfers: pending[p.player_id] } : p))

    return NextResponse.json({ players }, { status: 200 })
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}

// POST - 新增球员
export async function POST(req) {
  try {
    const userId = await getSessionUserId()

    if (!userId || !(await checkAdmin(userId))) {
      return NextResponse.json({ error: '沒有權限或尚未登入' }, { status: 403 })
    }

    const body = await req.json()
    const { name, team, original_name, english_last_name, batter_or_pitcher, identity } = body

    if (!name || !batter_or_pitcher) {
      return NextResponse.json({ error: '請提供球員姓名與類型' }, { status: 400 })
    }

    // 英文姓：有填才驗證、才寫入（沒填就不帶這個欄位）
    const englishLastName = cleanEnglishLastName(english_last_name)
    const englishError = englishLastNameError(englishLastName)
    if (englishError) return NextResponse.json({ error: englishError }, { status: 400 })

    const { data, error } = await supabase
      .from('player_list')
      .insert([
        {
          name,
          team: team || null,
          original_name: cleanOriginalName(name, original_name),
          ...(englishLastName ? { english_last_name: englishLastName } : {}),
          batter_or_pitcher,
          identity: identity || 'local',
          add_date: new Date().toISOString().split('T')[0],
          available: true
        }
      ])
      .select()

    if (error) {
      return NextResponse.json({ error: friendlyError(error, undefined, true) }, { status: 500 })
    }

    const newPlayer = data[0]

    // Auto-create WAIVER ownership records in all active leagues
    try {
      // Get all leagues that are NOT pre-draft or drafting now
      const { data: activeLeagues } = await supabase
        .from('league_statuses')
        .select('league_id, status')
        .not('status', 'in', '("pre-draft","drafting now")')

      if (activeLeagues && activeLeagues.length > 0) {
        // Fetch waiver_players_unfreeze_time for each active league
        const leagueIds = activeLeagues.map(l => l.league_id)
        const { data: leagueSettings } = await supabase
          .from('league_settings')
          .select('league_id, waiver_players_unfreeze_time')
          .in('league_id', leagueIds)

        const settingsMap = {}
        if (leagueSettings) {
          leagueSettings.forEach(ls => { settingsMap[ls.league_id] = ls.waiver_players_unfreeze_time })
        }

        // Calculate off_waiver for each league and build insert records
        // Taiwan time = UTC+8
        const nowTaiwan = getTaiwanDateString(new Date())

        const ownershipRecords = activeLeagues.filter(league => parseWaiverDays(settingsMap[league.league_id]) > 0).map(league => {
          const freezeDays = parseWaiverDays(settingsMap[league.league_id])

          // off_waiver = today (Taiwan) + freezeDays + 1 (full days must pass)
          const offWaiverStr = addTaiwanDays(nowTaiwan, freezeDays + 1)

          return {
            league_id: league.league_id,
            player_id: newPlayer.player_id,
            status: 'Waiver',
            manager_id: null,
            off_waiver: offWaiverStr
          }
        })

        if (ownershipRecords.length > 0) {
          const { error: ownershipError } = await supabase
            .from('league_player_ownership')
            .upsert(ownershipRecords, { onConflict: 'league_id,player_id', ignoreDuplicates: true })

          if (ownershipError) {
            console.error('Failed to create waiver ownership records:', ownershipError)
          }
        }
      }
    } catch (waiverErr) {
      // Non-blocking: log error but still return success for player creation
      console.error('Error creating waiver records:', waiverErr)
    }

    return NextResponse.json({ success: true, player: newPlayer }, { status: 201 })
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}

// PUT - 更新球员
export async function PUT(req) {
  try {
    const userId = await getSessionUserId()

    if (!userId || !(await checkAdmin(userId))) {
      return NextResponse.json({ error: '沒有權限或尚未登入' }, { status: 403 })
    }

    const body = await req.json()
    const { player_id, name, team, original_name, english_last_name, batter_or_pitcher, identity, available } = body

    if (!player_id) {
      return NextResponse.json({ error: '缺少球員編號' }, { status: 400 })
    }

    const updateData = {}
    if (name !== undefined || original_name !== undefined) {
      const { data: current } = await supabase.from('player_list').select('name, original_name').eq('player_id', player_id).maybeSingle()
      if (!current) return NextResponse.json({ error: '找不到這位球員' }, { status: 404 })
      Object.assign(updateData, resolvePlayerNames(current, { name, original_name }))
    }
    if (english_last_name !== undefined) {
      const englishLastName = cleanEnglishLastName(english_last_name)
      const englishError = englishLastNameError(englishLastName)
      if (englishError) return NextResponse.json({ error: englishError }, { status: 400 })
      updateData.english_last_name = englishLastName
    }
    // 球隊不能直接改：改初始球隊（更正登錄錯誤）或轉隊（有生效日）都要走 /api/admin/players/transfer，
    // 這樣整個系統才知道是從哪一天起換球隊。帶來的球隊和目前一樣就當作沒改。
    if (team !== undefined) {
      const { data: cur } = await supabase.from('player_list').select('team').eq('player_id', player_id).maybeSingle()
      if (!cur) return NextResponse.json({ error: '找不到這位球員' }, { status: 404 })
      if ((team || null) !== (cur.team || null)) {
        return NextResponse.json({ error: '球隊不能直接修改：請選「更改初始球隊」（更正一開始登錄錯的球隊），或「轉隊」（指定生效日）', code: 'TEAM_CHANGE_NOT_ALLOWED' }, { status: 400 })
      }
    }
    if (batter_or_pitcher !== undefined) updateData.batter_or_pitcher = batter_or_pitcher
    if (identity !== undefined) updateData.identity = identity
    if (available !== undefined) updateData.available = available

    if (Object.keys(updateData).length === 0) {
      const { data: same } = await supabase.from('player_list').select('*').eq('player_id', player_id).maybeSingle()
      return NextResponse.json({ success: true, player: same }, { status: 200 })
    }

    const { data, error } = await supabase
      .from('player_list')
      .update(updateData)
      .eq('player_id', player_id)
      .select()

    if (error) {
      return NextResponse.json({ error: friendlyError(error, undefined, true) }, { status: 500 })
    }

    return NextResponse.json({ success: true, player: data[0] }, { status: 200 })
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}

// DELETE - 删除球员
export async function DELETE(req) {
  try {
    const userId = await getSessionUserId()

    if (!userId || !(await checkAdmin(userId))) {
      return NextResponse.json({ error: '沒有權限或尚未登入' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const playerId = searchParams.get('player_id')

    if (!playerId) {
      return NextResponse.json({ error: '缺少球員編號' }, { status: 400 })
    }

    const missingFn = (error) => error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(error?.message || '')
    const needSql = { error: '資料庫還沒有「連帶刪除球員」的函式，請先執行 supabase/migrations/20261127_delete_player_cascade.sql' }

    // ?preview=1：只列出刪除這個球員會牽連哪些資料（各表幾筆），不刪任何東西
    if (searchParams.get('preview')) {
      const { data, error } = await supabase.rpc('player_delete_impact', { p_player_id: playerId })
      if (error) return NextResponse.json(missingFn(error) ? needSql : { error: friendlyError(error, undefined, true) }, { status: 500 })
      return NextResponse.json({ success: true, impact: data || [] }, { status: 200 })
    }

    // 在同一個資料庫交易裡，連同這個球員在其他表的資料（數據、選秀、聯盟持有、交易…）一起刪除；任何一步失敗就整個還原
    const { data, error } = await supabase.rpc('delete_player_cascade', { p_player_id: playerId })
    if (error) {
      if (missingFn(error)) return NextResponse.json(needSql, { status: 500 })
      if (error.code === 'P0002') return NextResponse.json({ error: '找不到這位球員（可能已經被刪除）' }, { status: 404 })
      return NextResponse.json({ error: friendlyError(error, undefined, true) }, { status: 500 })
    }

    return NextResponse.json({ success: true, deleted: data || {} }, { status: 200 })
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}
