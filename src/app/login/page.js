'use client'

import { useState, useEffect } from 'react'
import { getMyManagerId } from '@/lib/client/currentUser';
import { useRouter } from '@/lib/client/navigation'
import Link from 'next/link'
import { clearHomeBootstrapCache } from '@/lib/client/api/leagueRead'
import { clearNavbarBootstrapCache } from '@/lib/client/api/leagueRead'
import { clearUsernameCache } from '@/lib/client/usernameClient'
import AuthToast from '@/components/AuthToast'
import ResendVerification from '@/components/ResendVerification'
import AuthShell, {
  authLabelClass,
  authInputClass,
  authPrimaryButtonClass,
  authErrorBoxClass,
  authFooterClass,
  authLinkClass,
} from '@/components/AuthShell'

// 登入後要回去的頁面：只接受站內路徑（防止被導去外部網站）
const afterLoginPath = () => {
  try {
    const r = new URLSearchParams(window.location.search).get('redirect')
    if (r) {
      // 用瀏覽器自己的解析方式判斷（像 /%09/evil.com 這種寫法會被解成外部網址），只接受同網域
      const u = new URL(r, window.location.origin)
      if (u.origin === window.location.origin && r.startsWith('/') && !r.startsWith('//') && !r.includes('\\')) return u.pathname + u.search + u.hash
    }
  } catch (e) { }
  return '/home'
}

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [errorCode, setErrorCode] = useState('')
  const router = useRouter()
  const [isRedirecting, setIsRedirecting] = useState(false)
  const [toast, setToast] = useState(null) // { message, type }
  const [isLoggingIn, setIsLoggingIn] = useState(false)

  useEffect(() => {
    // 避免重複重定向檢查
    if (isRedirecting) return

    const user_id = getMyManagerId()
    if (!user_id) return

    // 使用 timeout 避免與 guard.js 的重定向衝突
    const timeoutId = setTimeout(() => {
      fetch('/api/username', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id }),
      })
        .then(res => res.json())
        .then(data => {
          if (data?.name && !isRedirecting) {
            setIsRedirecting(true)
            router.push(afterLoginPath())
          }
        })
        .catch(() => { })
    }, 100)

    return () => clearTimeout(timeoutId)
  }, [router, isRedirecting])

  const handleLogin = async () => {
    if (isLoggingIn) return
    setError('')
    setErrorCode('')
    setIsLoggingIn(true)

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include', // 必加這行才能接受 Set-Cookie
        body: JSON.stringify({ email, password }),
      })
      const result = await res.json()
      if (!res.ok || result.error) {
        setError(result.error || '登入失敗，請稍後再試')
        setErrorCode(result.code || '')
        setIsLoggingIn(false)
      } else {
        setToast({ message: '登入成功！', type: 'success' })

        // 清掉登入前（訪客狀態）的快取，否則跳轉到 /home 會讀到舊的訪客資料
        clearHomeBootstrapCache()
        clearNavbarBootstrapCache()
        clearUsernameCache()

        // 通知全站 auth 狀態已改變，讓 Navbar 等元件立即更新
        try { window.dispatchEvent(new Event('auth-changed')) } catch (e) { }

        // 延遲導向，讓用戶看到提示（期間按鈕維持轉圈狀態）
        setTimeout(() => {
          if (result.must_change_password) {
            router.push('/change-password')
          } else {
            router.push(afterLoginPath())
          }
        }, 1000)
      }
    } catch (err) {
      setError('登入時發生錯誤，請稍後再試')
      setIsLoggingIn(false)
    }
  }

  return (
    <AuthShell title="歡迎回來" subtitle="登入你的 CPBL Fantasy 帳號">
      <AuthToast
        show={!!toast}
        message={toast?.message}
        type={toast?.type}
        onClose={() => setToast(null)}
      />

      <form onSubmit={(e) => { e.preventDefault(); handleLogin() }} className="space-y-4">
        <div>
          <label htmlFor="email" className={authLabelClass}>電子信箱</label>
          <input
            id="email"
            className={authInputClass}
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            disabled={isLoggingIn}
            autoComplete="email"
          />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="password" className="block text-sm font-medium text-slate-700 dark:text-slate-300">密碼</label>
            <Link href="/forgot-password" className="text-xs text-cyan-600 hover:text-cyan-500 dark:text-cyan-400 dark:hover:text-cyan-300 transition">
              忘記密碼？
            </Link>
          </div>
          <input
            id="password"
            className={authInputClass}
            type="password"
            placeholder="輸入密碼"
            value={password}
            onChange={e => setPassword(e.target.value)}
            disabled={isLoggingIn}
            autoComplete="current-password"
          />
        </div>

        <button type="submit" disabled={isLoggingIn} className={authPrimaryButtonClass}>
          {isLoggingIn ? (
            <>
              <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              登入中…
            </>
          ) : (
            '登入'
          )}
        </button>
      </form>

      {error && (
        <div className={authErrorBoxClass}>
          <p>{error}</p>
          {errorCode === 'EMAIL_NOT_VERIFIED' && (
            <div className="mt-3">
              <ResendVerification
                email={email}
                onSent={() => setToast({ message: '驗證信已寄出，請到信箱收信', type: 'success' })}
              />
            </div>
          )}
        </div>
      )}

      <div className={authFooterClass}>
        還沒有帳號？{' '}
        <Link href="/register" className={authLinkClass}>
          立即註冊
        </Link>
        <span className="mx-2 opacity-40" aria-hidden>·</span>
        第一次使用？
        <Link href="/guide" className={authLinkClass}>
          看使用教學
        </Link>
      </div>
    </AuthShell>
  )
}
