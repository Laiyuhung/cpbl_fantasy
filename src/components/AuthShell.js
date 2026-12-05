'use client'

import ThemeToggle from '@/components/ThemeToggle'

/** 認證頁共用樣式（含深淺色變體），集中管理避免三頁重複 */
export const authLabelClass =
  'block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5'

export const authInputClass =
  'w-full bg-white border border-slate-300 text-slate-900 placeholder-slate-400 px-4 py-2.5 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/60 focus:border-cyan-500 transition disabled:opacity-50 dark:bg-slate-800/60 dark:border-slate-700 dark:text-white dark:placeholder-slate-500'

export const authPrimaryButtonClass =
  'w-full bg-cyan-600 hover:bg-cyan-500 text-white dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950 font-bold py-2.5 rounded-lg transition-all shadow-lg shadow-cyan-500/20 disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center gap-2'

export const authSecondaryButtonClass =
  'block w-full text-center bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 dark:bg-slate-800/60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 font-semibold py-2.5 rounded-lg transition'

export const authErrorBoxClass =
  'mt-4 text-sm rounded-lg p-3 text-red-700 bg-red-50 border border-red-200 dark:text-red-300 dark:bg-red-950/50 dark:border-red-900'

export const authFooterClass =
  'mt-6 pt-5 border-t border-slate-200 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400'

export const authLinkClass =
  'text-cyan-600 hover:text-cyan-500 dark:text-cyan-400 dark:hover:text-cyan-300 font-semibold transition'

/**
 * 認證頁面（登入／註冊／忘記密碼）共用外框：
 * 深／淺色雙主題（右上角切換、localStorage 記憶、預設深色）、
 * 青色光暈 + 細格線背景、中央玻璃卡片與品牌標誌。
 */
export default function AuthShell({ title, subtitle, children }) {
  return (
    <div className="relative min-h-screen flex items-center justify-center overflow-hidden px-4 py-10 bg-slate-100 dark:bg-slate-950 transition-colors">
      {/* 背景光暈與格線 */}
      <div className="pointer-events-none absolute -top-40 -left-40 w-[480px] h-[480px] rounded-full bg-amber-300/30 dark:bg-cyan-500/10 blur-3xl"></div>
      <div className="pointer-events-none absolute -bottom-40 -right-40 w-[480px] h-[480px] rounded-full bg-orange-300/25 dark:bg-sky-600/10 blur-3xl"></div>
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,#b39f7430_1px,transparent_1px),linear-gradient(to_bottom,#b39f7430_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#1e293b40_1px,transparent_1px),linear-gradient(to_bottom,#1e293b40_1px,transparent_1px)] bg-[size:40px_40px]"></div>

      {/* 主題切換按鈕 */}
      <ThemeToggle className="absolute top-4 right-4 z-10 w-10 h-10 flex items-center justify-center rounded-full border bg-white/80 border-slate-300 text-slate-600 hover:bg-white dark:bg-slate-900/80 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 backdrop-blur transition shadow-lg" />

      <div className="relative w-full max-w-md bg-white/90 border-slate-200 dark:bg-slate-900/80 dark:border-slate-800 backdrop-blur-xl border rounded-2xl shadow-2xl p-8 transition-colors">
        <div className="flex flex-col items-center mb-8">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-cyan-400 to-sky-600 flex items-center justify-center text-2xl shadow-lg shadow-cyan-500/20 mb-3">
            ⚾
          </div>
          {title && <h1 className="text-2xl font-black text-slate-900 dark:text-white tracking-wide">{title}</h1>}
          {subtitle && <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 text-center">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  )
}
