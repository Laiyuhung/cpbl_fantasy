'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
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

// 從「忘記密碼」信件的連結進來（/reset-password?token=...），自己設定一組新密碼。
function ResetPasswordForm() {
  const token = useSearchParams().get('token') || ''
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [toast, setToast] = useState(null)

  const handleSubmit = async () => {
    if (loading) return
    setError('')
    if (!token) return setError('重設連結不完整，請回到信件重新點一次連結')
    if (password.length < 6) return setError('密碼長度至少需要 6 個字元')
    if (password !== confirm) return setError('兩次輸入的密碼不一致')
    setLoading(true)
    try {
      const res = await fetch('/api/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok || result.error) {
        setError(result.error || '重設失敗，請稍後再試')
        setLoading(false)
        return
      }
      setDone(true)
      setToast({ message: '密碼已更新，請用新密碼登入', type: 'success' })
      setTimeout(() => router.push('/login'), 2500)
    } catch {
      setError('重設失敗，請稍後再試')
      setLoading(false)
    }
  }

  if (done) {
    return (
      <>
        <AuthToast show={!!toast} message={toast?.message} type={toast?.type} onClose={() => setToast(null)} />
        <div className="text-center text-sm text-slate-600 dark:text-slate-300">
          密碼已更新，正在帶你回到登入頁…
        </div>
        <div className={authFooterClass}>
          <Link href="/login" className={authLinkClass}>立即前往登入</Link>
        </div>
      </>
    )
  }

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); handleSubmit() }} className="space-y-4">
        <div>
          <label htmlFor="new-password" className={authLabelClass}>新密碼</label>
          <input id="new-password" className={authInputClass} type="password" placeholder="至少 6 個字元" value={password}
            onChange={(e) => setPassword(e.target.value)} disabled={loading} autoComplete="new-password" />
        </div>
        <div>
          <label htmlFor="confirm-password" className={authLabelClass}>再輸入一次</label>
          <input id="confirm-password" className={authInputClass} type="password" placeholder="再輸入一次新密碼" value={confirm}
            onChange={(e) => setConfirm(e.target.value)} disabled={loading} autoComplete="new-password" />
        </div>
        <button type="submit" disabled={loading} className={authPrimaryButtonClass}>
          {loading ? '更新中…' : '設定新密碼'}
        </button>
      </form>
      {error && <div className={authErrorBoxClass}>{error}</div>}
      <div className={authFooterClass}>
        連結過期了？{' '}
        <Link href="/forgot-password" className={authLinkClass}>重新申請</Link>
      </div>
    </>
  )
}

export default function ResetPasswordPage() {
  return (
    <AuthShell title="設定新密碼" subtitle="請輸入你想使用的新密碼，完成後就能用它登入">
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </AuthShell>
  )
}
