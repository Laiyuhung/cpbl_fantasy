'use client'

import { useState } from 'react'
import Link from 'next/link'
import ResendVerification from '@/components/ResendVerification'
import AuthShell, {
  authLabelClass,
  authInputClass,
  authPrimaryButtonClass,
  authSecondaryButtonClass,
  authErrorBoxClass,
  authFooterClass,
  authLinkClass,
} from '@/components/AuthShell'

const REGISTRATION_DISABLED = false

export default function RegisterPage() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const handleRegister = async () => {
    if (loading) return
    setError('')

    if (!name || !email || !password || !confirmPassword) {
      setError('請填寫所有欄位')
      return
    }
    if (password !== confirmPassword) {
      setError('兩次輸入的密碼不一致')
      return
    }
    if (password.length < 6) {
      setError('密碼長度至少需要 6 個字元')
      return
    }

    setLoading(true)

    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      })

      const result = await res.json()

      if (!res.ok || result.error) {
        setError(result.error || '註冊失敗，請稍後再試')
      } else {
        setSuccess(true)
      }
    } catch (err) {
      setError('註冊時發生錯誤，請稍後再試')
    } finally {
      setLoading(false)
    }
  }

  if (REGISTRATION_DISABLED) {
    return (
      <AuthShell title="暫停開放註冊">
        <div className="text-center">
          <div className="bg-amber-50 border-amber-300 dark:bg-amber-500/10 dark:border-amber-500/40 border rounded-lg p-4 mb-5">
            <p className="text-amber-700 dark:text-amber-300 text-sm">目前暫時停止開放新帳號註冊，造成不便敬請見諒。</p>
          </div>
          <Link href="/login" className={authSecondaryButtonClass}>
            返回登入
          </Link>
        </div>
      </AuthShell>
    )
  }

  if (success) {
    return (
      <AuthShell title="註冊成功！">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 mx-auto bg-emerald-500/15 rounded-full flex items-center justify-center">
            <svg className="w-9 h-9 text-emerald-500 dark:text-emerald-400" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <div className="bg-cyan-50 border-cyan-300 dark:bg-cyan-500/10 dark:border-cyan-500/40 border rounded-lg p-4 text-left">
            <p className="text-cyan-800 dark:text-cyan-200 font-semibold mb-1">驗證信已寄出</p>
            <p className="text-cyan-700 dark:text-cyan-300/90 text-sm break-all">
              我們已將驗證連結寄到 <strong className="text-slate-900 dark:text-white">{email}</strong>，請到信箱點擊連結完成驗證。
            </p>
          </div>
          <div className="bg-amber-50 border-amber-300 dark:bg-amber-500/10 dark:border-amber-500/40 border rounded-lg p-4 text-left">
            <p className="text-amber-800 dark:text-amber-200 text-sm">完成信箱驗證後才能登入</p>
            <p className="text-amber-700 dark:text-amber-300/80 text-xs mt-1">驗證連結將於 24 小時後失效</p>
            <p className="text-amber-700 dark:text-amber-300/80 text-xs mt-1">找不到信件？請檢查「垃圾郵件」或「促銷內容」匣</p>
          </div>
          <div className="pt-1">
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-2 text-left">等了幾分鐘還是沒收到？</p>
            <ResendVerification email={email} />
          </div>
          <Link href="/login" className={authPrimaryButtonClass}>
            前往登入
          </Link>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell title="建立帳號" subtitle="加入 CPBL Fantasy，開始你的夢幻球季">
      <form onSubmit={(e) => { e.preventDefault(); handleRegister() }} className="space-y-4">
        <div>
          <label htmlFor="name" className={authLabelClass}>暱稱</label>
          <input
            id="name"
            className={authInputClass}
            placeholder="在聯盟中顯示的名稱"
            value={name}
            onChange={e => setName(e.target.value)}
            disabled={loading}
            autoComplete="nickname"
          />
        </div>
        <div>
          <label htmlFor="email" className={authLabelClass}>電子信箱</label>
          <input
            id="email"
            className={authInputClass}
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={e => setEmail(e.target.value)}
            disabled={loading}
            autoComplete="email"
          />
        </div>
        <div>
          <label htmlFor="password" className={authLabelClass}>密碼</label>
          <input
            id="password"
            className={authInputClass}
            type="password"
            placeholder="至少 6 個字元"
            value={password}
            onChange={e => setPassword(e.target.value)}
            disabled={loading}
            autoComplete="new-password"
          />
        </div>
        <div>
          <label htmlFor="confirmPassword" className={authLabelClass}>確認密碼</label>
          <input
            id="confirmPassword"
            className={authInputClass}
            type="password"
            placeholder="再輸入一次密碼"
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            disabled={loading}
            autoComplete="new-password"
          />
        </div>

        <button type="submit" disabled={loading} className={authPrimaryButtonClass}>
          {loading ? (
            <>
              <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              註冊中…
            </>
          ) : (
            '註冊'
          )}
        </button>
      </form>

      {error && <div className={authErrorBoxClass}>{error}</div>}

      <div className={authFooterClass}>
        已經有帳號了？{' '}
        <Link href="/login" className={authLinkClass}>
          前往登入
        </Link>
      </div>
    </AuthShell>
  )
}
