'use client'

// 分享這個遊戲的按鈕：手機叫出系統分享面板，電腦複製連結。
// variant="sidebar"：側邊欄的導覽項目（rail = 側邊欄收合成圖示）；variant="card"：首頁的卡片。
import { shareGame, buildShareData } from '@/lib/shared/shareGame'
import { notify } from '@/lib/client/notice'

const ICON_D = 'M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z'

export async function runShare() {
  const origin = window.location.origin
  // 手機（主要輸入是手指）叫出系統分享面板；電腦即使瀏覽器有 navigator.share 也改為複製連結
  const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches
  const result = await shareGame({ origin, nav: navigator, preferSheet: touch })
  if (result === 'copied') notify({ type: 'success', title: '已複製邀請連結', message: '貼給朋友就能加入。' })
  else if (result === 'failed') notify({ type: 'error', title: '無法自動複製', message: `請手動複製：${buildShareData(origin).url}` }, 8000)
  return result
}

export default function ShareGameButton({ variant = 'sidebar', rail = false, itemClass = '' }) {
  if (variant === 'card') {
    return (
      <button
        type="button"
        onClick={runShare}
        data-testid="share-game-card"
        className="group flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors bg-slate-50 border-slate-200 hover:border-cyan-500/60 hover:bg-white dark:bg-slate-800/40 dark:border-slate-800 dark:hover:border-cyan-500/50 dark:hover:bg-slate-800/70"
      >
        <span className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center bg-cyan-500/10 text-cyan-600 dark:text-cyan-300">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={ICON_D} /></svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-slate-900 dark:text-white">分享給朋友</span>
          <span className="block text-[11px] text-slate-400 dark:text-slate-500">邀朋友一起組聯盟</span>
        </span>
      </button>
    )
  }
  return (
    <button type="button" onClick={runShare} title="分享給朋友" data-testid="nav-share" className={`${itemClass} w-full ${rail ? 'justify-center px-0' : ''}`}>
      <svg className="w-[18px] h-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d={ICON_D} /></svg>
      {!rail && '分享給朋友'}
    </button>
  )
}
