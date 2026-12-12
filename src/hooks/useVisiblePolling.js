'use client'
import { useEffect, useRef } from 'react'
import { createVisiblePoller } from '@/lib/shared/visiblePoller'

// 定時輪詢，但分頁在背景（document.hidden）時暫停，回到前景時立刻補抓一次。
// 後台面板開著不看的時候就不再打 API（效能 issue #41）。
//   useVisiblePolling(load, 15000, ready)   // ready 為 false 時完全不跑
// 第一次的載入由呼叫端自己做（和原本的寫法一樣）；這裡只負責「之後的定時重抓」。
export default function useVisiblePolling(fn, intervalMs, enabled = true) {
  const fnRef = useRef(fn)
  fnRef.current = fn
  useEffect(() => {
    if (!enabled) return undefined
    return createVisiblePoller(() => fnRef.current(), intervalMs)
  }, [intervalMs, enabled])
}
