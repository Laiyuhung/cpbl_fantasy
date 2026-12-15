import { NextResponse } from 'next/server'
import { ApiError } from '@/lib/shared/apiError'
import { addPlayer } from '@/lib/server/domains/player'
import { loadPlayersList } from '@/lib/server/loaders/playersList'
import { withApi, withTiming } from '@/lib/server/handler'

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

// 新增球員 API（只有網站管理員）
export const POST = withApi(async (request) => ({ player_id: await addPlayer(await request.json()) }), { access: 'siteAdmin', label: 'playerslist POST' })

export const GET = withTiming(handleGet)
