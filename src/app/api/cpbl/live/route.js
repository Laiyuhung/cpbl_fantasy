import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'

// 一場比賽的官網數據（比分、逐局、每位打者的每個打席、投手成績、目前局面）。
//   GET /api/cpbl/live?year=2026&kindCode=A&gameSno=308
//   · 只讀資料庫 cpbl_game_boxscores，**絕對不會直接打官網**（不管多少玩家在看，官網都不會多一個請求）
//   · 資料由排程（/api/cron/cpbl-ingest 或 scripts/cpbl-ingest.mjs）每 5 分鐘把進行中的比賽抓進來，結束後不再更新
//   · 這場還沒有資料（還沒開打／還沒抓／官網還沒有）→ 404，pending: true
export async function GET(request) {
  try {
    const userId = await getSessionUserId()
    if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })

    const q = new URL(request.url).searchParams
    const year = Number(q.get('year'))
    const kindCode = String(q.get('kindCode') || 'A').toUpperCase()
    const gameSno = Number(q.get('gameSno'))
    if (!Number.isInteger(year) || year < 1990 || year > 2100) return NextResponse.json({ success: false, error: 'year 格式不正確' }, { status: 400 })
    if (!/^[A-Z]$/.test(kindCode)) return NextResponse.json({ success: false, error: 'kindCode 格式不正確' }, { status: 400 })
    if (!Number.isInteger(gameSno) || gameSno < 1 || gameSno > 9999) return NextResponse.json({ success: false, error: 'gameSno 格式不正確' }, { status: 400 })

    const { data: row, error } = await supabaseAdmin.from('cpbl_game_boxscores')
      .select('data, finished, fetched_at, last_error').eq('season', year).eq('kind_code', kindCode).eq('game_no', gameSno).maybeSingle()
    if (error) throw error
    if (!row?.data) {
      return NextResponse.json({ success: false, pending: true, error: '這場比賽還沒有數據（比賽開打後會每 5 分鐘更新一次）' }, { status: 404 })
    }
    return NextResponse.json({ success: true, ...row.data, stored: { finished: row.finished, fetchedAt: row.fetched_at } })
  } catch (err) {
    console.error('[cpbl-live] 失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取數據失敗') }, { status: 500 })
  }
}
