import { withApi } from '@/lib/server/handler'
import { getSwitch, setSwitch } from '@/lib/server/domains/adminSystem'

// 通知總開關（只有網站管理員能讀寫）：關閉後【所有人】都不會再收到新通知（站內與推播）。沒有這一列＝開啟。
// 旗標存在 system_settings（見 src/lib/server/systemFlags.js），規則在 domains/adminSystem。

export const GET = withApi(async () => {
  const { value, updatedAt } = await getSwitch('notifications')
  return { enabled: value, updatedAt }
}, { access: 'siteAdmin', label: 'admin/notifications-switch', showRaw: true })

export const POST = withApi(async (request) => {
  const { enabled } = await request.json().catch(() => ({}))
  return { enabled: await setSwitch('notifications', enabled) }
}, { access: 'siteAdmin', label: 'admin/notifications-switch', showRaw: true })
