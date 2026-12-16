import { withApi } from '@/lib/server/handler'
import { bulkSchedule } from '@/lib/server/domains/adminCpbl'

// 後台中職賽程：批次修改／批次刪除（先全部檢查，沒問題才動資料；任何一場不合規就整批不動）。只有網站管理員。
//   POST { action: 'update', uuids: [...], updates: { away, home, swap, time, stadium, clear_stadium } }
//   POST { action: 'delete', uuids: [...] }
// update 裡沒給的欄位＝不變更。time 為 HH:mm（台灣時間，每場保留自己的日期）。
// 不能處理的場次回 409，附 { blocked: [每場原因] }；改到一半失敗回 500，附 { applied }。
export const POST = withApi(async (request) => bulkSchedule(await request.json()),
  { access: 'siteAdmin', label: 'CPBL Schedule Bulk API', fallback: '伺服器發生錯誤' })
