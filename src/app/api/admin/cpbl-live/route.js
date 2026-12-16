import { NextResponse } from 'next/server'
import { withApi, fail } from '@/lib/server/handler'
import { getLiveSyncStatus, saveLiveSyncConfig, liveSyncAction } from '@/lib/server/domains/adminCpbl'

// 後台「即時同步監控」。只有網站管理員。
//   GET   → 設定、每場比賽的階段與下次抓取時間、本月用量、官網斷路器、最近的執行紀錄（只讀資料庫，不打官網）
//   PUT   → 更新設定（部分欄位即可）：{ enabled, pre_minutes, pre_interval_min, live_interval_min, post_interval_min, post_minutes, include_minor, max_games_per_run, monthly_credit_cap, min_remaining_credits }
//   POST  → { action: 'dry' }          試算這一刻會抓哪幾場（不打官網、不扣額度）
//           { action: 'run' }          立刻執行一輪（會扣 credits；不看總開關，其他安全閥照常）
//           { action: 'clear_block' }  手動解除官網斷路器
export const dynamic = 'force-dynamic'

const readJson = async (request) => {
  try { return { body: await request.json() } } catch { return { bad: fail(400, '請求內容格式不正確') } }
}

export const GET = withApi(async () => getLiveSyncStatus(), { access: 'siteAdmin', label: 'admin/cpbl-live GET', fallback: '讀取即時同步狀態失敗', showRaw: true })

export const PUT = withApi(async (request, _ctx, { userId }) => {
  const { body, bad } = await readJson(request)
  if (bad) return bad
  return saveLiveSyncConfig(userId, body)
}, { access: 'siteAdmin', label: 'admin/cpbl-live PUT', fallback: '儲存設定失敗', showRaw: true })

export const POST = withApi(async (request) => {
  const { body, bad } = await readJson(request)
  if (bad) return bad
  const out = await liveSyncAction(body?.action)
  // run 的成敗看這一輪的 status（被擋、全部失敗 → success: false，但仍是 200，畫面要顯示結果）
  if (body?.action === 'run') return NextResponse.json({ success: out.result.status !== 'error', result: out.result })
  return out // dry → { success: true, result }；clear_block → { success: true }
}, { access: 'siteAdmin', label: 'admin/cpbl-live POST', fallback: '操作失敗', showRaw: true })
