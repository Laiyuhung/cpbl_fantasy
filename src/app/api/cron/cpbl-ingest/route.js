import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { ingestToday, ingestBackfill } from '@/lib/server/cpblIngest'
import { runLiveTick } from '@/lib/server/cpblLiveSync'
import { runTransTick } from '@/lib/server/cpblTransSync'
import { friendlyError } from '@/lib/shared/apiError'

// 排程入口（每 5 分鐘呼叫一次）：把「今天、已過開賽時間、資料庫顯示還沒結束」的比賽從官網抓進資料庫。
//   GET /api/cron/cpbl-ingest                       Header：Authorization: Bearer <CPBL_INGEST_SECRET>
//   GET /api/cron/cpbl-ingest?mode=backfill&limit=1  補歷史：已打完但資料庫還沒有的比賽（最多 5 場，預設 1）
//   GET /api/cron/cpbl-ingest?mode=live             即時同步：每分鐘由資料庫排程（cpbl_live_tick）呼叫，依後台設定與各場階段決定抓誰（見 cpblLiveSync.js）
//   加 &dry=1 只列出會抓哪些、不打官網
//   mode=live 也會順便跑一次「升降登錄自動登錄」（cpblTransSync.js，要在後台開啟；沒開或不在窗口內什麼都不做）
//   · 不是公開 API：沒帶或帶錯 secret 一律 401（沒設定 CPBL_INGEST_SECRET 時也一律 401，不會變成人人可打）
//   · 抓取是在「呼叫這個網址的那台伺服器」上執行，官網看到的就是那台的 IP。官網會擋機房 IP 的話，改用
//     scripts/cpbl-ingest.mjs 在沒被擋的電腦上排程（兩者效果相同）。
//   · 一次最多抓 5 場、場間隔 4 秒，總共不超過約 20 秒（vercel.json 的 API 上限是 20 秒）
export const maxDuration = 60

export async function GET(request) {
  const secret = process.env.CPBL_INGEST_SECRET // 專屬變數：不跟 Vercel 上原本的 CRON_SECRET 共用
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ success: false, error: '未授權' }, { status: 401 })
  }
  try {
    const q = new URL(request.url).searchParams
    const dryRun = q.get('dry') === '1'
    if (q.get('mode') === 'live') {
      const result = await runLiveTick(supabaseAdmin, { trigger: 'cron', dryRun })
      // 升降登錄自動抓取（開賽前 40 分鐘起每 5 分鐘一次，多場窗口重疊共用；自己判斷時間與開關，失敗不影響即時同步）
      let trans = null
      if (!dryRun) trans = await runTransTick(supabaseAdmin, { trigger: 'cron' }).catch((e) => ({ status: 'error', message: friendlyError(e, '升降登錄失敗', true) }))
      return NextResponse.json({ success: result.status !== 'error', ...result, trans: trans && { status: trans.status, message: trans.message } })
    }
    const result = q.get('mode') === 'backfill'
      ? await ingestBackfill(supabaseAdmin, { limit: Math.min(5, Math.max(1, Number(q.get('limit')) || 1)), delayMs: 4000, dryRun })
      : await ingestToday(supabaseAdmin, { maxGames: 5, delayMs: 4000, concurrency: 3, dryRun })
    return NextResponse.json({ success: true, ...result })
  } catch (err) {
    console.error('[cpbl-ingest] 失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '抓取失敗') }, { status: 500 })
  }
}
