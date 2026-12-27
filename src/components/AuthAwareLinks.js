'use client'

// 404 頁與使用教學頁的連結：登入了就不顯示「登入」。
// 兩種頁面本身都維持靜態產生（不在伺服器端讀 cookie），掛載後才讀前端的 user_id cookie 決定要不要補上登入連結。
// 還不知道的時候（掛載前）只放「回首頁」：已登入的人不會看到一閃而過的「登入」；
// 教學頁的「登入」「註冊」放在「回首頁」的左邊，補上時「回首頁」不會跟著移位。
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { isLoggedIn } from '@/lib/client/currentUser'
import { authLinks } from '@/lib/shared/authLinks'
import { STATUS_PRIMARY_BTN, STATUS_GHOST_BTN } from '@/components/StatusPage'

function useLoggedIn() {
  const [loggedIn, setLoggedIn] = useState(null)
  useEffect(() => { setLoggedIn(isLoggedIn()) }, [])
  return loggedIn
}

const guideLinkClass = 'text-slate-600 hover:underline dark:text-slate-300'

/** variant="guide"：教學頁上方導覽右側；variant="notfound"：404 頁的按鈕列 */
export default function AuthAwareLinks({ variant = 'guide' }) {
  const plan = authLinks({ loggedIn: useLoggedIn() })

  if (variant === 'notfound') {
    return (
      <>
        {plan.showLogin && <a href="/login" className={STATUS_PRIMARY_BTN}>前往登入</a>}
        <a href="/home" className={plan.primary === 'home' ? STATUS_PRIMARY_BTN : STATUS_GHOST_BTN}>回首頁</a>
      </>
    )
  }

  return (
    <div className="flex items-center gap-4" data-testid="guide-auth-links" data-auth-state={plan.state}>
      {plan.showLogin && <Link href="/login" className={guideLinkClass}>登入</Link>}
      {plan.showRegister && <Link href="/register" className={guideLinkClass}>註冊</Link>}
      <Link href="/home" className={guideLinkClass}>回首頁</Link>
    </div>
  )
}
