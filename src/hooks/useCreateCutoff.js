'use client'
// 首頁、導覽列、公開聯盟頁、加入頁用的「入口要不要顯示」（#507）。三個階段（台灣日期）：
//   · 截止前（今天 < 最晚可選開始計分日 − 5 天）：全部顯示。
//   · 截止日起到最晚可選日當天：hideCreate（建立與續開的入口收掉，不是灰掉）；加入公開聯盟仍顯示。
//   · 過了最晚可選日（今天 > 最晚可選日）：hideCreate、hideJoin 都收掉。
//   網站管理員不受建立／續開截止與加入截止限制：hideCreate、joinBlocked 對管理員為 false（伺服器端也放行）。
//   hideJoin 只管「入口」，對管理員也收掉；管理員仍可用直接連結（伺服器端放行）。
//   還沒讀到、讀不到時一律顯示入口（真正的把關在伺服器端，這裡只是收入口）。
import { useEffect, useState } from 'react'
import { getCreateCutoff } from '@/lib/client/systemSettingsClient'
import { getUsernameInfo } from '@/lib/client/usernameClient'

export default function useCreateCutoff() {
  const [state, setState] = useState({ ready: false, cutoff: null, isSiteAdmin: false })

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const cutoff = await getCreateCutoff()
      let isSiteAdmin = false
      if (cutoff?.closed) {
        try {
          const info = await getUsernameInfo()
          isSiteAdmin = Boolean(info?.is_admin ?? info?.isAdmin)
        } catch { /* 沒登入或讀不到：當作一般使用者 */ }
      }
      if (!cancelled) setState({ ready: true, cutoff, isSiteAdmin })
    })()
    return () => { cancelled = true }
  }, [])

  const { cutoff, isSiteAdmin } = state
  return {
    ready: state.ready,
    cutoff,
    isSiteAdmin,
    hideCreate: Boolean(cutoff?.closed) && !isSiteAdmin,
    hideJoin: Boolean(cutoff?.pastLastOption),
    joinBlocked: Boolean(cutoff?.pastLastOption) && !isSiteAdmin,
  }
}
