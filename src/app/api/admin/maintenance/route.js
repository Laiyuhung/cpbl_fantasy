import { withApi } from '@/lib/server/handler'
import { getSwitch, setSwitch } from '@/lib/server/domains/adminSystem'

// 維護模式開關（只有網站管理員能讀寫）。開啟後，src/middleware.js 會把所有「非管理員」的請求導向 /maintenance（API 回 503）。
// 旗標存在 system_settings（見 src/lib/server/systemFlags.js），規則在 domains/adminSystem。

export const GET = withApi(async () => {
  const { value, updatedAt } = await getSwitch('maintenance')
  return { underMaintenance: value, updatedAt }
}, { access: 'siteAdmin', label: 'admin/maintenance', showRaw: true })

export const POST = withApi(async (request) => {
  const { enabled } = await request.json().catch(() => ({}))
  return { underMaintenance: await setSwitch('maintenance', enabled) }
}, { access: 'siteAdmin', label: 'admin/maintenance', showRaw: true })
