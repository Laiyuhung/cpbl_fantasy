'use client'
// 全站的 useRouter：和 next/navigation 的 useRouter 完全相同，只是 push／replace 會先通知換頁進度條（navProgress），
// 讓「點了卡片、按鈕之後要等一下才換頁」的情況立刻有回饋。其他頁面請 import 這支，不要直接用 next/navigation 的 useRouter（ESLint 會擋）。
import { useMemo } from 'react'
// eslint-disable-next-line no-restricted-imports -- 這裡就是包裝的地方
import { useRouter as useNextRouter } from 'next/navigation'
import { startNav, targetChangesPath } from '@/lib/client/navProgress'

function notify(href) {
  if (typeof window === 'undefined') return
  const here = { origin: window.location.origin, pathname: window.location.pathname }
  if (targetChangesPath(String(href), here)) startNav()
}

export function useRouter() {
  const router = useNextRouter()
  return useMemo(() => ({
    ...router,
    push: (href, options) => { notify(href); return router.push(href, options) },
    replace: (href, options) => { notify(href); return router.replace(href, options) },
  }), [router])
}
