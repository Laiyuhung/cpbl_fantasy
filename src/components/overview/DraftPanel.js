'use client'

import { PRIMARY_BUTTON } from './shared'

function CountdownTile({ value, label }) {
  return (
    <div className="min-w-[68px] sm:min-w-[104px] rounded-2xl border border-beige-300 bg-white/60 dark:border-white/10 dark:bg-white/5 px-3 py-3 sm:py-5 text-center backdrop-blur">
      <div className="text-3xl sm:text-5xl font-black tabular-nums text-slate-900 dark:text-white leading-none">{String(value).padStart(2, '0')}</div>
      <div className="mt-2 text-[11px] sm:text-xs font-bold tracking-widest text-cyan-800 dark:text-cyan-200/70">{label}</div>
    </div>
  )
}

// 選秀時間面板：倒數計時、進入選秀室、管理員提醒。淺色是米色、深色維持深色（與主視覺一致）。
export default function DraftPanel({ draftTime, leagueStatus, draftTimeStatus, countdown, onEnterDraft, canManage, isFinalized }) {
  const formatted = new Date(draftTime).toLocaleString('zh-TW', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', hour: '2-digit', minute: '2-digit', hour12: false,
  })

  return (
    <section className="relative overflow-hidden rounded-3xl border border-beige-300 bg-gradient-to-br from-beige-100 via-beige-100 to-amber-100 shadow-sm dark:border-slate-800 dark:from-slate-900 dark:via-slate-900 dark:to-sky-950 dark:shadow-xl dark:shadow-slate-900/20">
      <div className="pointer-events-none absolute -top-24 right-0 w-80 h-80 rounded-full bg-amber-400/25 dark:bg-sky-500/15 blur-3xl"></div>
      <div className="relative p-6 sm:p-8 text-center">
        <p className="text-xs font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">線上選秀</p>
        <h2 className="mt-2 text-2xl sm:text-3xl font-black text-slate-900 dark:text-white">{formatted}</h2>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:text-amber-300 font-bold">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
            隊伍數必須是偶數
          </span>
          {canManage && !isFinalized && (
            <span className="px-3 py-1 rounded-full border border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300 font-bold">
              選秀前請先到「聯盟設定」鎖定隊伍名單
            </span>
          )}
        </div>

        <div className="mt-7">
          {leagueStatus === 'drafting now' ? (
            <div className="flex flex-col items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_10px_rgba(52,211,153,0.7)]"></span>
                <span className="text-xl sm:text-2xl font-black text-emerald-700 dark:text-emerald-300">選秀正在進行中！</span>
              </div>
              <button onClick={onEnterDraft} className={`${PRIMARY_BUTTON} flex items-center gap-2 text-lg px-10 py-4 rounded-2xl`}>
                進入選秀室
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
              </button>
            </div>
          ) : draftTimeStatus === 'passed' ? (
            <div className="inline-flex items-center gap-3 px-7 py-3.5 rounded-full border border-red-500/40 bg-red-500/10">
              <svg className="w-6 h-6 text-red-600 dark:text-red-300" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              <span className="text-xl font-black text-red-700 dark:text-red-200">選秀時間已到，等待系統開始</span>
            </div>
          ) : draftTimeStatus === 'upcoming' && countdown ? (
            <div className="flex justify-center gap-2 sm:gap-4 flex-wrap">
              <CountdownTile value={countdown.days} label="天" />
              <CountdownTile value={countdown.hours} label="時" />
              <CountdownTile value={countdown.minutes} label="分" />
              <CountdownTile value={countdown.seconds} label="秒" />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
