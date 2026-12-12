'use client'
// 計分方式說明：一個小小的「i」，點開看三種計分方式怎麼算（目前聯盟使用的那一種會標出來）。
// 有出現計分方式名稱的地方，都放一顆在旁邊。
import { useState } from 'react'
import ModalShell, { MODAL_PRIMARY_BTN } from '@/components/ModalShell'
import { SCORING_TYPES, SCORING_TYPE_INFO, SCORING_COMMON_RULES } from '@/lib/shared/scoringTypes'

export default function ScoringTypeInfo({ type, className = '', label = '計分方式說明' }) {
  const [open, setOpen] = useState(false)
  const stop = (e) => { e.stopPropagation(); e.preventDefault() }
  return (
    <>
      <button
        type="button"
        onClick={(e) => { stop(e); setOpen(true) }}
        aria-label={label}
        title={label}
        data-testid="scoring-info-btn"
        className={`inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-current text-[10px] font-black italic leading-none opacity-60 transition-opacity hover:opacity-100 focus:opacity-100 ${className}`}
      >
        i
      </button>
      <ModalShell
        isOpen={open}
        onClose={() => setOpen(false)}
        title="計分方式說明"
        subtitle="三種計分方式，差別在於「勝負怎麼決定」與「戰績怎麼累計」"
        maxWidth="max-w-2xl"
        footer={<div className="flex justify-end"><button type="button" className={MODAL_PRIMARY_BTN} onClick={() => setOpen(false)}>知道了</button></div>}
      >
        <div data-testid="scoring-info-modal" className="space-y-4">
          {SCORING_TYPES.map((key) => {
            const info = SCORING_TYPE_INFO[key]
            const current = key === type
            return (
              <section
                key={key}
                data-testid={`scoring-info-${info.short}`}
                className={`rounded-2xl border p-4 ${current ? 'border-cyan-400 bg-cyan-50/70 dark:border-cyan-400/60 dark:bg-cyan-500/10' : 'border-slate-200 dark:border-white/10'}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-black text-slate-900 dark:text-white">{info.short}</h3>
                  <span className="text-xs text-slate-400">{key}</span>
                  {current && <span className="rounded-full bg-cyan-500 px-2 py-0.5 text-[11px] font-bold text-slate-950">目前聯盟使用</span>}
                </div>
                <p className="mt-1 text-sm font-semibold text-cyan-700 dark:text-cyan-300">{info.tagline}</p>
                <dl className="mt-3 space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                  <div><dt className="inline font-bold text-slate-900 dark:text-white">比分：</dt><dd className="inline">{info.howScore}</dd></div>
                  <div><dt className="inline font-bold text-slate-900 dark:text-white">勝負：</dt><dd className="inline">{info.howWin}</dd></div>
                  <div><dt className="inline font-bold text-slate-900 dark:text-white">戰績：</dt><dd className="inline">{info.howRecord}</dd></div>
                  <div className="rounded-lg bg-slate-100 px-3 py-2 text-[13px] dark:bg-white/5"><span className="font-bold">舉例　</span>{info.example}</div>
                </dl>
              </section>
            )
          })}
          <section className="rounded-2xl border border-slate-200 p-4 dark:border-white/10">
            <h3 className="text-base font-black text-slate-900 dark:text-white">三種都適用的規則</h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {SCORING_COMMON_RULES.map((rule) => <li key={rule}>{rule}</li>)}
            </ul>
          </section>
        </div>
      </ModalShell>
    </>
  )
}
