'use client'

import { useEffect } from 'react'
import { useRouter } from '@/lib/client/navigation'
import PageLoader from '@/components/PageLoader'

export default function Home() {
  const router = useRouter()

  useEffect(() => {
    // 檢查是否已登入
    // const isLoggedIn = document.cookie.includes('user_id=')
    
    router.replace('/home')
    // if (isLoggedIn) {
    //   router.replace('/home')
    // } else {
    //   router.replace('/login')
    // }
  }, [router])

  // 顯示載入畫面避免閃爍
  return <PageLoader fullScreen text="載入中…" />
}
