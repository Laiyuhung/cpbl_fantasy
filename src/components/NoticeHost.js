'use client'

import { useEffect, useRef, useState } from 'react'
import NoticeToast from '@/components/NoticeToast'
import { subscribeNotice } from '@/lib/client/notice'

// 掛在 layout 一次，接收 notify() 發出的提示
export default function NoticeHost() {
  const [state, setState] = useState({ show: false })
  const timer = useRef(null)

  useEffect(() => {
    const off = subscribeNotice((notice, ms) => {
      clearTimeout(timer.current)
      setState({ show: true, ...notice })
      timer.current = setTimeout(() => setState((s) => ({ ...s, show: false })), ms)
    })
    return () => { off(); clearTimeout(timer.current) }
  }, [])

  const { show, ...props } = state
  return <NoticeToast show={show} onClose={() => setState((s) => ({ ...s, show: false }))} {...props} />
}
