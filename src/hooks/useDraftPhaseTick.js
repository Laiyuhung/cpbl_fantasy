'use client'
import { useEffect, useState } from 'react'
import { msUntilPanelChange } from '@/lib/shared/draftWaitPoll'

// 選秀面板（DraftPanel）的階段到點時重新繪製一次（#508）。
// 面板的階段由「現在時間」決定（準備中 → 時間已到 → 選秀沒有正常開始）；歸零之後倒數不再每秒更新，
// 沒有別的狀態變化會讓面板重繪，所以要有一個計時器在階段邊界叫它重畫，否則畫面會永遠停在歸零時的樣子。
// 只負責重繪，不讀 API、不導頁。回傳值只是讓呼叫端依賴它（每次重繪後重新計算下一個邊界）。
export default function useDraftPhaseTick({ draftTime, status }) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const wait = msUntilPanelChange({ now: Date.now(), draftTime, status })
    if (wait === null) return undefined
    const timer = setTimeout(() => setTick((n) => n + 1), wait)
    return () => clearTimeout(timer)
  }, [draftTime, status, tick])
  return tick
}
