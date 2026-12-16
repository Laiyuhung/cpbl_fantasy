import { NextResponse } from 'next/server'
import { withApi } from '@/lib/server/handler'
import { getBoxCadence } from '@/lib/server/domains/adminCpbl'

// 「即時數據」模式的前端抓取節奏：和後台爬官網的頻率一致（賽前 5／比賽中 3／賽後 5／卡住 15 分鐘，設定在 /admin/live-sync）。
// 同一時間有好幾場比賽在不同階段時，取「間隔最小」的那個（例如一場賽前＋一場比賽中 → 3 分鐘）。
// 只讀資料庫，不碰官網。回傳：
//   active       現在有沒有正在同步的比賽
//   phase        目前最急的階段（live／pre／post／stalled／minor；沒有時 waiting／idle／off）
//   intervalSec  前端該多久重抓一次（沒有進行中的比賽時為 null）
//   wakeAt       沒有進行中的比賽時，下一場進入賽前窗口的時間（前端只設一個計時器在那時醒來，期間完全不問）；沒有下一場或同步關閉時為 null
//   nextAt       進行中比賽裡最早的下一次爬取時間（前端據此對齊，爬完馬上抓）
//   fetchedAt    資料庫最近一次爬到資料的時間（有變才重抓畫面）
export const GET = withApi(async () => {
  return NextResponse.json({ success: true, ...(await getBoxCadence()) }, { headers: { 'Cache-Control': 'no-store' } })
}, { access: 'session', label: 'cpbl/box-cadence' })
