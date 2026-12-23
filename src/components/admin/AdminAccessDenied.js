'use client'
// 後台頁面「沒有管理員權限／無法確認權限」的畫面（取代瀏覽器的 alert）。
import { useRouter } from '@/lib/client/navigation'
import { StateScreen } from '@/components/leagueForm/ui'

export default function AdminAccessDenied({ title = '你沒有管理員權限', text = '這個頁面只有網站管理員能使用。如果你認為這是錯的，請聯絡網站管理員。', backHref = '/home', backLabel = '回首頁' }) {
  const router = useRouter()
  return <StateScreen tone="red" title={title} text={text} actionLabel={backLabel} onAction={() => router.push(backHref)} />
}
