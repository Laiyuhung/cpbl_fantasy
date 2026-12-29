'use client'
import { useEffect, useRef } from 'react'
import { GHOST_BTN, PRIMARY_BTN } from '@/components/leagueForm/ui'

// 加入聯盟頁的「目前無法加入」遮罩（#516）。blocked 時：
//   · 背景內容加 inert：不能用滑鼠點、也不能用鍵盤（Tab／Shift+Tab／Enter）操作，輔助工具也讀不到；同時維持模糊與 pointer-events-none，視覺與鍵盤行為一致。
//   · 遮罩是對話框（role="dialog" aria-modal="true"，標題用 aria-labelledby），出現時把焦點移到遮罩內第一個按鈕；遮罩內的導覽按鈕照常可用。
// blocked 的來源（隊伍已滿、已鎖定、已選秀、名額被預留、過了最晚可選日）由呼叫端決定，這裡只管「擋住時要怎麼擋」。
// onBrowse 為 null（加入公開聯盟的入口已收掉）時不顯示「瀏覽公開聯盟」。
export default function JoinBlockGuard({
  blocked,
  message,
  onBrowse = null,
  onHome,
  children,
}) {
  const firstButton = useRef(null)

  // 遮罩出現（含載入後才發現被擋住）時，把焦點移進遮罩內；被擋之前焦點可能還在背景的按鈕上
  useEffect(() => {
    if (blocked) firstButton.current?.focus()
  }, [blocked])

  return (
    <>
      <div
        data-testid="join-content"
        inert={blocked ? true : undefined}
        className={`transition-all duration-300 ${blocked ? 'pointer-events-none blur-sm' : ''}`}
      >
        {children}
      </div>

      {blocked && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm"></div>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="join-blocked-title"
            data-testid="join-blocked-dialog"
            className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-6 sm:p-8 text-center shadow-2xl"
          >
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/15">
              <svg className="h-8 w-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
            </div>
            <h2 id="join-blocked-title" className="mb-2 text-xl font-black text-slate-900 dark:text-white">目前無法加入</h2>
            <p className="mb-6 text-sm text-slate-600 dark:text-slate-300" data-testid="join-blocked-reason">{message}</p>
            <div className="flex gap-3">
              {onBrowse && <button ref={firstButton} type="button" onClick={onBrowse} className={`${GHOST_BTN} flex-1`}>瀏覽公開聯盟</button>}
              <button ref={onBrowse ? null : firstButton} type="button" onClick={onHome} className={`${PRIMARY_BTN} flex-1`}>回首頁</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
