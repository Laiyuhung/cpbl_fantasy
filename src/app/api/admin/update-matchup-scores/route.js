import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'

import { requireSiteAdmin } from '@/lib/auth'

// 對戰比分結算 ＋ 排名刷新（資料庫函式 run_matchup_refresh，見 supabase/migrations/20261216_run_matchup_refresh.sql）。
// 呼叫端：後台「數據登錄」頁（每場登錄成功後、以及手動按鈕）。換日那一次由資料庫排程 matchup-rollover 負責。
// 如果資料庫還沒有 run_matchup_refresh（還沒執行 20261216），退回只結算對戰（原本的行為），不會壞掉。
export async function POST() {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    let { data, error } = await supabaseAdmin.rpc('run_matchup_refresh')
    let standingsRefreshed = true

    if (error && (error.code === 'PGRST202' || error.code === '42883' || /run_matchup_refresh/.test(error.message || ''))) {
      standingsRefreshed = false
      ;({ error } = await supabaseAdmin.rpc('update_matchup_scores'))
      data = null
    }

    if (error) {
      console.error('[Update Matchup Scores API] RPC Error:', error)
      return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }

    // run_matchup_refresh 每一步各自獨立：有一步失敗仍會回傳 ok:false 與錯誤內容
    if (data && data.ok === false) {
      console.error('[Update Matchup Scores API] 部分步驟失敗：', data.errors)
      return NextResponse.json({ success: false, error: `部分步驟失敗：${Object.keys(data.errors || {}).join('、')}`, details: data }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      message: standingsRefreshed ? 'Matchup scores and standings updated successfully' : 'Matchup scores updated successfully',
      standings_refreshed: standingsRefreshed,
      seconds: data?.seconds ?? null,
      updated_at: new Date().toISOString(),
    })
  } catch (error) {
    console.error('[Update Matchup Scores API] Server Error:', error)
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 })
  }
}
