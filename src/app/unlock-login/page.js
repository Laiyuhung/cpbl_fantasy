'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import AuthShell, { authPrimaryButtonClass, authErrorBoxClass, authFooterClass, authLinkClass } from '@/components/AuthShell'

// 從「登入已暫時鎖定」信件的連結進來（/unlock-login?token=...）。
// 開頁面不會解鎖，要按下按鈕才會（避免信箱的連結預覽／防毒掃描自動點開就把鎖解掉）。
function UnlockForm() {
  const token = useSearchParams().get('token') || ''
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')

  const unlock = async () => {
    if (loading) return
    setError('')
    if (!token) return setError('解鎖連結不完整，請回到信件重新點一次連結')
    setLoading(true)
    try {
      const res = await fetch('/api/login/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      const result = await res.json().catch(() => ({}))
      if (!res.ok || result.error) {
        setError(result.error || '解鎖失敗，請稍後再試')
        setLoading(false)
        return
      }
      setDone(true)
    } catch {
      setError('解鎖失敗，請稍後再試')
      setLoading(false)
    }
  }

  if (done) {
    return (
      <>
        <div data-testid="unlock-done" className="text-center text-sm text-slate-600 dark:text-slate-300">已解除登入鎖定，現在可以重新登入了。</div>
        <div className={authFooterClass}>
          <Link href="/login" className={authLinkClass}>前往登入</Link>
        </div>
      </>
    )
  }

  return (
    <>
      <button data-testid="unlock-button" type="button" onClick={unlock} disabled={loading} className={authPrimaryButtonClass}>
        {loading ? '解除中…' : '解除登入鎖定'}
      </button>
      {error && <div className={authErrorBoxClass}>{error}</div>}
      <div className={authFooterClass}>
        不是你本人？請直接忽略，並到登入頁用{' '}
        <Link href="/forgot-password" className={authLinkClass}>忘記密碼</Link> 重設密碼
      </div>
    </>
  )
}

export default function UnlockLoginPage() {
  return (
    <AuthShell title="解除登入鎖定" subtitle="你的帳號因為連續輸錯密碼被暫時鎖住，確認是你本人就按下按鈕">
      <Suspense fallback={null}>
        <UnlockForm />
      </Suspense>
    </AuthShell>
  )
}
