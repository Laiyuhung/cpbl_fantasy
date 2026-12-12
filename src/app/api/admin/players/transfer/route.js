import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { requireSiteAdmin } from '@/lib/server/auth'
import { getTaiwanDateString, addTaiwanDays } from '@/lib/shared/taiwanDate'
import { invalidateTeamHistory } from '@/lib/server/playerTeams'
import { friendlyError } from '@/lib/shared/apiError'

// 球員轉隊（可指定生效日：過去、今天、未來都可以）。
//   GET    ?player_id=…                         這位球員的轉隊紀錄（由舊到新）
//   POST   { player_id, new_team, effective_date, note? }   登錄轉隊
//   POST   { player_id, release: true, effective_date, note? }   設為自由球員（沒有下家，固定即日起，不用帶 effective_date；之後可再用轉隊簽進球隊）
//   DELETE ?player_id=…                         撤銷最近一次轉隊（還沒生效的、或打錯的）
// 生效日 ≤ 今天：player_list.team 馬上換；生效日在未來：到了那天才換（資料庫排程／讀取前自動補），整個系統從生效日起依新球隊顯示。
const TEAMS = ['統一獅', '富邦悍將', '樂天桃猿', '中信兄弟', '味全龍', '台鋼雄鷹']
const MAX_AHEAD_DAYS = 400
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

function friendly(error) {
  if (/Could not find the function .*release_player|function .*release_player.* does not exist/i.test(error?.message || '')) return { status: 500, message: '資料庫還沒有「設為自由球員」功能，請先執行 supabase/migrations/20270102_player_release.sql' }
  const msg = error?.message || '轉隊失敗'
  if (error?.code === 'P0002' || /player not found/.test(msg)) return { status: 404, message: '找不到這位球員' }
  if (/function .* does not exist|Could not find the function/i.test(msg)) return { status: 500, message: '資料庫還沒有轉隊功能，請先執行 supabase/migrations/20261128_player_transfer_scheduling.sql' }
  // 資料庫自己丟的中文錯誤（生效日太早、已經是這隊、沒有可撤銷的…）直接給管理員看
  return { status: 400, message: friendlyError(error, '轉隊失敗', true) }
}

export async function GET(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const playerId = new URL(request.url).searchParams.get('player_id')
  if (!playerId) return NextResponse.json({ success: false, error: '缺少 player_id' }, { status: 400 })
  const { data, error } = await supabase
    .from('player_team_history')
    .select('id, team, start_date, end_date, note')
    .eq('player_id', playerId)
    .order('start_date', { ascending: true })
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
  const today = getTaiwanDateString(new Date())
  const rows = data || []
  const latest = rows.length ? rows[rows.length - 1] : null
  return NextResponse.json({
    success: true,
    today,
    history: rows.map((r) => ({ ...r, status: r.start_date > today ? 'scheduled' : (!r.end_date || r.end_date >= today) ? 'current' : 'past' })),
    can_cancel: rows.length >= 2 || (rows.length === 1 && !!rows[0].end_date), // 最近一次是「釋出」也可以撤銷
    released: !!latest && !!latest.end_date && latest.end_date < today, // 目前是自由球員
    release_scheduled: !!latest && !!latest.end_date && latest.end_date >= today ? latest.end_date : null,
    latest_start: latest?.start_date || null,
  })
}

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  const { player_id: playerId, new_team: newTeam, effective_date: effectiveIn, note, release } = body || {}
  const effective = release ? getTaiwanDateString(new Date()) : effectiveIn // 設為自由球員：固定即日起生效
  if (!playerId) return NextResponse.json({ success: false, error: '缺少 player_id' }, { status: 400 })
  if (!release && !TEAMS.includes(newTeam)) return NextResponse.json({ success: false, error: '請選擇新球隊' }, { status: 400 })
  if (!isDate(effective)) return NextResponse.json({ success: false, error: '生效日格式不正確（YYYY-MM-DD）' }, { status: 400 })
  const today = getTaiwanDateString(new Date())
  if (effective > addTaiwanDays(today, MAX_AHEAD_DAYS)) return NextResponse.json({ success: false, error: `生效日不能超過今天之後 ${MAX_AHEAD_DAYS} 天` }, { status: 400 })
  if (effective < '2000-01-02') return NextResponse.json({ success: false, error: '生效日太早' }, { status: 400 })
  const cleanNote = String(note ?? '').trim().slice(0, 100) || null

  // 未來生效的轉隊需要 20261128 的新版函式（舊版會立刻換球隊）。還沒執行就先擋下，避免誤用。
  if (effective > today) {
    const { error: probe } = await supabase.rpc('apply_due_player_transfers')
    if (probe) { const f = friendly(probe); return NextResponse.json({ success: false, error: friendlyError(f, undefined, true) }, { status: f.status }) }
  }

  const { error } = release
    ? await supabase.rpc('release_player', { p_player_id: playerId, p_effective: effective, p_note: cleanNote })
    : await supabase.rpc('record_player_transfer', { p_player_id: playerId, p_new_team: newTeam, p_effective: effective, p_note: cleanNote })
  if (error) { const f = friendly(error); return NextResponse.json({ success: false, error: friendlyError(f, undefined, true) }, { status: f.status }) }
  invalidateTeamHistory()
  return NextResponse.json({ success: true, effective_date: effective, immediate: effective <= today })
}

// PUT { player_id, initial_team }：更改「初始球隊」（一開始登錄錯球隊的更正，不是轉隊，不留轉隊紀錄）
export async function PUT(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  const { player_id: playerId, initial_team: team } = body || {}
  if (!playerId) return NextResponse.json({ success: false, error: '缺少 player_id' }, { status: 400 })
  if (!TEAMS.includes(team)) return NextResponse.json({ success: false, error: '請選擇球隊' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_player_initial_team', { p_player_id: playerId, p_team: team })
  if (error) { const f = friendly(error); return NextResponse.json({ success: false, error: friendlyError(f, undefined, true) }, { status: f.status }) }
  invalidateTeamHistory()
  return NextResponse.json({ success: true, team: data })
}

export async function DELETE(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  const playerId = new URL(request.url).searchParams.get('player_id')
  if (!playerId) return NextResponse.json({ success: false, error: '缺少 player_id' }, { status: 400 })
  const { data, error } = await supabase.rpc('cancel_player_transfer', { p_player_id: playerId })
  if (error) { const f = friendly(error); return NextResponse.json({ success: false, error: friendlyError(f, undefined, true) }, { status: f.status }) }
  invalidateTeamHistory()
  return NextResponse.json({ success: true, team: data })
}
