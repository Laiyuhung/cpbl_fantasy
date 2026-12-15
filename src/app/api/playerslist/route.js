import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin'
import { friendlyError, ApiError } from '@/lib/shared/apiError'
import { loadPlayersList, clearPlayersListCache } from '@/lib/server/loaders/playersList'
import { withTiming } from '@/lib/server/handler'

// GET - 獲取球員列表
async function handleGet(req) {
  try {
    const { searchParams } = new URL(req.url);
    // ?date=YYYY-MM-DD：回傳「那一天」的球隊與賽事資訊（管理端登錄過去的每日數據、先發名單用）。不帶就是台灣今天。
    const players = await loadPlayersList({
      availableOnly: searchParams.get('available') !== 'false',
      date: searchParams.get('date'),
      hideTest: searchParams.get('hide_test') === '1',
    });
    return NextResponse.json({ success: true, players });
  } catch (err) {
    if (err instanceof ApiError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    console.error('Server error:', err);
    return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}

// 新增球員 API
export async function POST(req) {
  const { errorResponse: authError } = await requireSiteAdmin()
  if (authError) return authError

  try {
    const body = await req.json()
    const { Name, Team, 原名, pitch_side, identity, B_or_P, Available, add_date } = body
    if (!Name || !B_or_P) {
      return NextResponse.json({ success: false, error: 'Name 與 B_or_P 為必填' }, { status: 400 })
    }

    // 取得目前最大 Player_no
    const { data: maxData, error: maxErr } = await supabase
      .from('playerslist')
      .select('Player_no')
      .order('Player_no', { ascending: false })
      .limit(1)
      .single()
    if (maxErr) throw new Error('查詢 Player_no 失敗: ' + maxErr.message)
    const nextPlayerNo = (maxData?.Player_no || 0) + 1

    // 新增球員
    const { error: insertErr } = await supabase.from('playerslist').insert([
      {
        Player_no: nextPlayerNo,
        Name,
        Team: Team || null,
        原名: 原名 || null,
        pitch_side: pitch_side || null,
        identity: identity || null,
        B_or_P,
        Available: Available ?? 'V', // 預設 V
        add_date: add_date || new Date().toISOString().slice(0, 10)
      }
    ])
    if (insertErr) throw new Error('新增球員失敗: ' + insertErr.message)
    clearPlayersListCache()

    return NextResponse.json({ success: true, Player_no: nextPlayerNo })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err) || String(err) }, { status: 500 })
  }
}

export const GET = withTiming(handleGet)
