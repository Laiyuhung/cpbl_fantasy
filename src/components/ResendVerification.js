'use client'

import { useEffect, useState } from 'react'
import { authInputClass } from '@/components/AuthShell'

const COOLDOWN_SECONDS = 60

/**
 * 重新寄送驗證信（登入頁、註冊成功畫面、驗證失敗頁共用）。
 * - 傳入 email 就直接寄；沒傳則顯示信箱輸入框（例如驗證連結過期時不知道信箱）
 * - 寄出後有 60 秒冷卻；後端另有每個帳號每天 5 封的上限，超過會顯示後端訊息
 */
export default function ResendVerification({ email: initialEmail = '', onSent }) {
  const [email, setEmail] = useState(initialEmail)
  const [sending, setSending] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [status, setStatus] = useState(null) // { ok: boolean, message: string }

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown(c => c - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  const handleResend = async () => {
    if (sending || cooldown > 0) return
    if (!email) {
      setStatus({ ok: false, message: '請輸入註冊時的電子信箱' })
      return
    }
    setSending(true)
    setStatus(null)
    try {
      const res = await fetch('/api/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json()

      if (res.ok && data.success) {
        setStatus({ ok: true, message: '驗證信已寄出！找不到的話請檢查垃圾郵件匣。' })
        setCooldown(COOLDOWN_SECONDS)
        onSent?.()
      } else if (res.ok && data.message) {
        // 例如「這個信箱已經完成驗證」
        setStatus({ ok: true, message: data.message })
      } else {
        setStatus({ ok: false, message: data.error || '驗證信寄送失敗' })
      }
    } catch (e) {
      setStatus({ ok: false, message: '寄送驗證信時發生錯誤' })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-2 text-left">
      {!initialEmail && (
        <input
          className={authInputClass}
          type="email"
          placeholder="輸入註冊時的電子信箱"
          value={email}
          onChange={e => setEmail(e.target.value)}
          disabled={sending}
          autoComplete="email"
        />
      )}
      <button
        type="button"
        onClick={handleResend}
        disabled={sending || cooldown > 0}
        className="text-sm bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-700 dark:text-cyan-300 py-2 px-4 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {sending ? '寄送中…' : cooldown > 0 ? `已寄出（${cooldown} 秒後可再寄）` : '重新寄送驗證信'}
      </button>
      {status && (
        <p className={`text-xs ${status.ok ? 'text-emerald-600 dark:text-emerald-300' : 'text-red-600 dark:text-red-300'}`}>
          {status.message}
        </p>
      )}
    </div>
  )
}
