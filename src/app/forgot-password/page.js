'use client'

import { useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import Link from 'next/link'
import AuthShell, {
  authLabelClass,
  authInputClass,
  authPrimaryButtonClass,
  authErrorBoxClass,
  authFooterClass,
  authLinkClass,
} from '@/components/AuthShell'
import AuthToast from '@/components/AuthToast'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState(null) // { message, type }
  const router = useRouter()

  const handleSubmit = async () => {
    if (loading) return
    setError('')
    if (!email) {
      setError('請輸入電子信箱')
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const result = await res.json()
      if (!res.ok || result.error) {
        setError(result.error || '密碼重設失敗，請稍後再試')
        setLoading(false)
      } else {
        // 成功：顯示提示後返回登入頁（期間按鈕維持轉圈狀態）
        setToast({ message: result.message || '如果這個信箱已註冊，重設連結會寄到你的信箱', type: 'success' })
        setTimeout(() => router.push('/login'), 2500)
      }
    } catch (e) {
      setError('密碼重設失敗，請稍後再試')
      setLoading(false)
    }
  }

  return (
    <AuthShell
      title="忘記密碼"
      subtitle="輸入註冊時的電子信箱，我們會寄一個重設連結給你，點開後自己設定新密碼"
    >
      <AuthToast
        show={!!toast}
        message={toast?.message}
        type={toast?.type}
        onClose={() => setToast(null)}
      />

      <form onSubmit={(e) => { e.preventDefault(); handleSubmit() }} className="space-y-4">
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

        <button type="submit" disabled={loading} className={authPrimaryButtonClass}>
          {loading ? (
            <>
              <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              寄送中…
            </>
          ) : (
            '寄送重設連結'
          )}
        </button>
      </form>

      {error && <div className={authErrorBoxClass}>{error}</div>}

      <div className="mt-4 flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 border-slate-200 dark:bg-slate-800/40 dark:border-slate-700/60 border rounded-lg p-3">
        <svg className="w-4 h-4 mt-0.5 shrink-0 text-amber-500 dark:text-amber-400" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126z" />
        </svg>
        <span>為了保護帳號，不論信箱有沒有註冊，這裡的提示都一樣。收不到信件時，請檢查「垃圾郵件」或「促銷內容」匣；連結 1 小時內有效。</span>
      </div>

      <div className={authFooterClass}>
        想起密碼了？{' '}
        <Link href="/login" className={authLinkClass}>
          返回登入
        </Link>
      </div>
    </AuthShell>
  )
}
