'use client'
import { useEffect, useRef } from 'react'
import { createDraftStatusWatcher } from '@/lib/shared/draftWaitPoll'

// 總攬頁等選秀時，在選秀前 30 分鐘內自動重讀聯盟狀態（#502）。節奏與停止條件見 src/lib/shared/draftWaitPoll.js。
//   useDraftStatusPolling({ draftTime, status, draftType, fetchStatus, onStatus })
// fetchStatus 回傳狀態字串（只讀狀態，不讀整個總攬資料）；onStatus 收到新狀態時只更新狀態。
// 選秀時間或狀態變動時自動重算排程；離開頁面清掉計時器與事件。
export default function useDraftStatusPolling({ draftTime, status, draftType, fetchStatus, onStatus, enabled = true }) {
  const paramsRef = useRef({ draftTime, status, draftType })
  paramsRef.current = { draftTime, status, draftType }
  const fetchRef = useRef(fetchStatus)
  fetchRef.current = fetchStatus
  const onStatusRef = useRef(onStatus)
  onStatusRef.current = onStatus
  const watcherRef = useRef(null)

  useEffect(() => {
    if (!enabled) return undefined
    const watcher = createDraftStatusWatcher({
      getParams: () => paramsRef.current,
      fetchStatus: () => fetchRef.current(),
      onStatus: (next) => onStatusRef.current(next),
    })
    watcherRef.current = watcher
    return () => { watcher.stop(); watcherRef.current = null }
  }, [enabled])

  useEffect(() => {
    watcherRef.current?.reschedule()
  }, [draftTime, status, draftType])
}
