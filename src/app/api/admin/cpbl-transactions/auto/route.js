import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getTransAutoStatus, transAutoAction } from '@/lib/server/domains/adminCpbl'

// 升降登錄自動抓取（只有網站管理員）：
//   GET                          → 開關、窗口設定、上次抓取、接下來要不要抓、最近幾次結果、Scrape.do 剩餘額度
//   POST { enabled: true|false } → 開關
//   POST { action: 'run', apply: false|true } → 立刻抓一次（手動，不看開關與時間窗口）：apply=false 只預覽「會登錄哪些」，apply=true 才寫入資料庫。每次扣 Scrape.do 額度。
export const GET = withApi(async () => getTransAutoStatus(),
  { access: 'siteAdmin', label: 'cpbl-transactions/auto GET', fallback: '讀取狀態失敗', showRaw: true })

export const POST = withApi(async (request) => {
  const body = await request.json().catch(() => ({}))
  const out = await transAutoAction(body)
  // run 的成敗看這一輪的 status（失敗時 success: false，但仍是 200，畫面要顯示結果）
  if ('run' in out) return NextResponse.json({ success: out.run.status !== 'error', ...out.run })
  return out
}, { access: 'siteAdmin', label: 'cpbl-transactions/auto POST', fallback: '處理失敗', showRaw: true })
