import { withApi } from '@/lib/server/handler'
import { getSwitch, setSwitch } from '@/lib/server/domains/adminSystem'

// 續開聯盟開關（只有網站管理員能讀寫）：預設關閉，開啟後聯盟管理員才能續開已結束的聯盟。
// 旗標存在 system_settings（見 src/lib/server/systemFlags.js），規則在 domains/adminSystem。

export const GET = withApi(async () => {
  const { value, updatedAt } = await getSwitch('renew')
  return { enabled: value, updatedAt }
}, { access: 'siteAdmin', label: 'admin/renew-switch', showRaw: true })

export const POST = withApi(async (request) => {
  const { enabled } = await request.json().catch(() => ({}))
  return { enabled: await setSwitch('renew', enabled) }
}, { access: 'siteAdmin', label: 'admin/renew-switch', showRaw: true })
