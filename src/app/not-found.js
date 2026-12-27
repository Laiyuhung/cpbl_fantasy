import StatusPage from '@/components/StatusPage'
import AuthAwareLinks from '@/components/AuthAwareLinks'

export const metadata = { title: '找不到頁面 | CPBL Fantasy' }

// 打錯網址時顯示（取代 Next.js 預設的英文 404）。純靜態，不連資料庫；按鈕依登入狀態由 AuthAwareLinks 在掛載後決定。
export default function NotFound() {
  return (
    <StatusPage
      code="404"
      title="找不到這個頁面"
      actions={<AuthAwareLinks variant="notfound" />}
    >
      <p>網址可能打錯了，或是這個頁面已經不存在。</p>
    </StatusPage>
  )
}
