'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { clearHomeBootstrapCache } from '@/lib/client/homeBootstrapClient'
import { clearNavbarBootstrapCache } from '@/lib/client/navbarBootstrapClient'
import { clearUsernameCache } from '@/lib/client/usernameClient'
import AuthToast from '@/components/AuthToast'
import AuthShell, {
  authLabelClass,
  authInputClass,
  authPrimaryButtonClass,
  authErrorBoxClass,
} from '@/components/AuthShell'

export default function ChangePasswordPage() {
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [checking, setChecking] = useState(true)
  const [isAuthorized, setIsAuthorized] = useState(false)
  const [toast, setToast] = useState(null) // { message, type }
  const router = useRouter()

  useEffect(() => {
    let cancelled = false

    const checkAuth = async () => {
      // 未帶 user_id cookie，直接視為未登入
      const hasCookie = document.cookie.split('; ').some(row => row.startsWith('user_id='))
      if (!hasCookie) {
        router.replace('/login')
        return
      }

      try {
        const res = await fetch('/api/username', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        })
        const data = await res.json()

        if (cancelled) return

        if (!res.ok || !data?.name) {
          router.replace('/login')
          return
        }

        if (!data.must_change_password) {
          // 不需要強制改密碼，直接回首頁
          router.replace('/home')
          return
        }

        setIsAuthorized(true)
      } catch (err) {
        if (!cancelled) router.replace('/login')
      } finally {
        if (!cancelled) setChecking(false)
      }
    }

    checkAuth()
    return () => { cancelled = true }
  }, [router])

  const handleSubmit = async () => {
    if (loading) return
    setError('')

    if (!newPassword || newPassword.length < 6) {
      setError('密碼長度至少需要 6 個字元')
      return
    }
    if (newPassword !== confirm) {
      setError('兩次輸入的密碼不一致')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/user/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword }),
      })
      const result = await res.json()

      if (!res.ok || result.error) {
        setError(result.error || '密碼更新失敗，請稍後再試')
        setLoading(false)
        return
      }

      setToast({ message: '密碼已更新！', type: 'success' })

      // 清掉快取並通知全站 auth 狀態改變，讓 Navbar 等元件立即反映最新狀態
      clearHomeBootstrapCache()
      clearNavbarBootstrapCache()
      clearUsernameCache()
      try { window.dispatchEvent(new Event('auth-changed')) } catch (e) { }

      setTimeout(() => router.push('/home'), 1000)
    } catch (e) {
      setError('密碼更新失敗，請稍後再試')
      setLoading(false)
    }
  }

  if (checking || !isAuthorized) {
    return (
      <AuthShell title="驗證身分中">
        <div className="flex flex-col items-center py-6">
          <svg className="w-10 h-10 animate-spin text-cyan-500 dark:text-cyan-400" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
          <p className="text-slate-500 dark:text-slate-400 mt-4 text-sm">確認中，請稍候…</p>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title="設定新密碼"
      subtitle="為了帳號安全，請在繼續使用前設定一組新密碼"
    >
      <AuthToast
        show={!!toast}
        message={toast?.message}
        type={toast?.type}
        onClose={() => setToast(null)}
      />

      <form onSubmit={(e) => { e.preventDefault(); handleSubmit() }} className="space-y-4">
        <div>
          <label htmlFor="newPassword" className={authLabelClass}>新密碼</label>
          <input
            id="newPassword"
            className={authInputClass}
            type="password"
            placeholder="至少 6 個字元"
            value={newPassword}
            onChange={e => setNewPassword(e.target.value)}
            disabled={loading}
            autoComplete="new-password"
            autoFocus
          />
        </div>
        <div>
          <label htmlFor="confirmPassword" className={authLabelClass}>確認新密碼</label>
          <input
            id="confirmPassword"
            className={authInputClass}
            type="password"
            placeholder="再輸入一次新密碼"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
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
              更新中…
            </>
          ) : (
            '更新密碼'
          )}
        </button>
      </form>

      {error && <div className={authErrorBoxClass}>{error}</div>}
    </AuthShell>
  )
}
