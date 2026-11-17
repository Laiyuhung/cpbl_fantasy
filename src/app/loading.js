import PageLoader from '@/components/PageLoader'

// 切換頁面、頁面程式碼還在載入時立刻顯示（全站共用），避免空白畫面。
export default function Loading() {
  return <PageLoader text="載入中…" />
}
