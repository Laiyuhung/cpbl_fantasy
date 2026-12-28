import { NextResponse } from 'next/server'
import { requireCronSecret } from '@/lib/server/cronAuth'
import { settleRatings } from '@/lib/server/domains/rating'

// 玩家戰績分每日結算（issue #484）。由資料庫排程 rating-settle 每天呼叫一次（見 migration 20270168，用 Vault 的 cpbl_app_url／cpbl_cron_secret）。
// 不是公開 API：沒帶或帶錯 CPBL_INGEST_SECRET 一律 401。
// 總開關 system_settings.rating_enabled 預設關閉（2027 賽季前不結算）；關閉時這支只會在 cron_business_runs 記一筆「沒有結算」。
// 結算是冪等的整批重放：同一天重複呼叫不會重複加分，對戰分數被修正時會從該週起重算。

export async function GET(request) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  const result = await settleRatings()
  return NextResponse.json({ success: result.ok, ...result }, { status: result.ok ? 200 : 500 })
}
