'use client'
import { useEffect, useRef } from 'react'
import { GHOST_BTN, PRIMARY_BTN } from '@/components/leagueForm/ui'
import { trapTarget, FOCUSABLE_SELECTOR } from '@/lib/shared/focusTrap'

// 加入聯盟頁的「目前無法加入」遮罩（#516、#521）。blocked 時：
//   · 背景內容加 inert：不能用滑鼠點、也不能用鍵盤（Tab／Shift+Tab／Enter）操作，輔助工具也讀不到；同時維持模糊與 pointer-events-none，視覺與鍵盤行為一致。
//   · 遮罩是對話框（role="dialog" aria-modal="true"，標題用 aria-labelledby），出現時把焦點移到遮罩內第一個可聚焦元素；遮罩內的導覽按鈕照常可用。
//   · 焦點留在對話框內（#521）：inert 只擋住背景內容，導覽列等「頁面外框」仍可被 Tab 聚焦。所以對話框顯示期間：
//       - Tab 在最後一個元素、Shift+Tab 在第一個元素時循環（trapTarget）；焦點若不在對話框內（導覽列、BODY）按 Tab，拉回對話框；
//       - 焦點跑到對話框外（focusin）就拉回來；
//       - 可聚焦的元素變了（例如「瀏覽公開聯盟」晚一步被收掉）導致焦點落到 BODY 時，重新把焦點移進對話框。
// blocked 的來源（隊伍已滿、已鎖定、已選秀、名額被預留、過了最晚可選日）由呼叫端決定，這裡只管「擋住時要怎麼擋」。
// onBrowse 為 null（加入公開聯盟的入口已收掉）時不顯示「瀏覽公開聯盟」。
export default function JoinBlockGuard({
  blocked,
  message,
  onBrowse = null,
  onHome,
  children,
}) {
  const dialogRef = useRef(null)
  const hasBrowse = Boolean(onBrowse)

  // 焦點留在對話框內。依賴 hasBrowse：按鈕集合改變時重新跑一次，把掉到 BODY 的焦點拉回對話框。
  useEffect(() => {
    if (!blocked) return undefined
    const dialog = dialogRef.current
    if (!dialog) return undefined
    const focusables = () => [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)]
    const place = (target) => {
      const list = focusables()
      if (target?.dialog || list.length === 0) dialog.focus()
      else list[Math.min(Math.max(target.index, 0), list.length - 1)]?.focus()
    }
    const onKeyDown = (e) => {
      if (e.key !== 'Tab') return
      const list = focusables()
      const target = trapTarget({ count: list.length, activeIndex: list.indexOf(document.activeElement), shift: e.shiftKey })
      if (!target) return
      e.preventDefault()
      place(target)
    }
    const onFocusIn = (e) => {
      if (dialog.contains(e.target)) return
      place({ index: 0 })
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', onFocusIn)
    // 遮罩剛出現、或焦點掉到對話框外（按鈕被移除後落到 BODY）：移進對話框
    if (!dialog.contains(document.activeElement)) place({ index: 0 })
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [blocked, hasBrowse])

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
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="join-blocked-title"
            tabIndex={-1}
            data-testid="join-blocked-dialog"
            className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-6 sm:p-8 text-center shadow-2xl outline-none"
          >
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-500/15">
              <svg className="h-8 w-8 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
            </div>
            <h2 id="join-blocked-title" className="mb-2 text-xl font-black text-slate-900 dark:text-white">目前無法加入</h2>
            <p className="mb-6 text-sm text-slate-600 dark:text-slate-300" data-testid="join-blocked-reason">{message}</p>
            <div className="flex gap-3">
              {hasBrowse && <button type="button" onClick={onBrowse} className={`${GHOST_BTN} flex-1`}>瀏覽公開聯盟</button>}
              <button type="button" onClick={onHome} className={`${PRIMARY_BTN} flex-1`}>回首頁</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
