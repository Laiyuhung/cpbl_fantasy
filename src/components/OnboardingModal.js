'use client'
// 首頁的第一次登入新手引導：簡短的幾個步驟，連到使用教學。
// 「開始使用」與點進教學都算看過（onSeen）；用右上角 X／Esc／點背景只是這次先關掉，下次進首頁還會再出現。
import Link from 'next/link'
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'
import { guideHref } from '@/lib/shared/onboarding'

export default function OnboardingModal({ steps, joined, onSeen, onDismiss }) {
  return (
    <ModalShell
      isOpen
      onClose={onDismiss}
      title="歡迎來到中職 Fantasy"
      subtitle={joined ? '你已經在聯盟裡了，接下來大概是這樣玩：' : '第一次來？大概是這樣玩：'}
      maxWidth="max-w-lg"
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/guide" onClick={onSeen} className="text-sm font-bold text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-300">
            看完整使用教學
          </Link>
          <button type="button" onClick={onSeen} className={MODAL_PRIMARY_BTN}>開始使用</button>
        </div>
      )}
    >
      <ol className="space-y-3" data-testid="onboarding-steps">
        {steps.map((step, i) => (
          <li key={step.key} className="flex gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-cyan-500 text-sm font-black text-slate-950">{i + 1}</span>
            <div className="min-w-0">
              <div className="font-bold text-slate-900 dark:text-white">{step.title}</div>
              <p className="mt-0.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{step.body}</p>
              {step.guides?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {step.guides.map((g) => (
                    <Link key={g.slug} href={guideHref(g.slug)} onClick={onSeen} data-testid={`onboarding-guide-${g.slug}`} className={`${MODAL_GHOST_BTN} !px-3 !py-1 text-xs`}>
                      {g.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </ModalShell>
  )
}
