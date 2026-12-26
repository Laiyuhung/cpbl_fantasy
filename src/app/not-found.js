import StatusPage, { STATUS_PRIMARY_BTN, STATUS_GHOST_BTN } from '@/components/StatusPage'

export const metadata = { title: '找不到頁面 | CPBL Fantasy' }

// 打錯網址時顯示（取代 Next.js 預設的英文 404）。純靜態，不連資料庫。
export default function NotFound() {
  return (
    <StatusPage
      code="404"
      title="找不到這個頁面"
      actions={(
        <>
          <a href="/home" className={STATUS_PRIMARY_BTN}>回首頁</a>
          <a href="/login" className={STATUS_GHOST_BTN}>前往登入</a>
        </>
      )}
    >
      <p>網址可能打錯了，或是這個頁面已經不存在。</p>
    </StatusPage>
  )
}
