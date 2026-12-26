import Link from 'next/link'
import GuideShell from '@/components/guide/GuideShell'
import { GUIDE_CHAPTERS, GUIDE_UPCOMING } from '@/lib/shared/guideContent'

export const metadata = {
  title: '使用教學｜CPBL Fantasy',
  description: '從註冊、加入或建立聯盟、選秀到排陣容，一步一步看懂 CPBL Fantasy 怎麼玩。',
}

// 使用教學目錄。不用登入就能看。內容在 src/lib/shared/guideContent.js。
export default function GuideIndexPage() {
  return (
    <GuideShell>
      <h1 className="text-3xl font-black text-slate-900 dark:text-white">使用教學</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        第一次玩 CPBL Fantasy？照著順序看，就能完成「註冊 → 加入或建立聯盟 → 選秀 → 排陣容」。每一章都寫的是目前網站實際的規則。
      </p>

      <ol className="mt-6 grid gap-3 sm:grid-cols-2">
        {GUIDE_CHAPTERS.map((c, i) => (
          <li key={c.slug}>
            <Link
              href={`/guide/${c.slug}`}
              className="flex h-full gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-cyan-400 dark:border-white/10 dark:bg-slate-900/70 dark:hover:border-cyan-400/60"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan-500 text-sm font-black text-slate-950">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-base font-black text-slate-900 dark:text-white">{c.title}</span>
                <span className="mt-1 block text-sm leading-relaxed text-slate-600 dark:text-slate-300">{c.summary}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>

      {GUIDE_UPCOMING.length > 0 && (
        <section className="mt-8 rounded-2xl border border-dashed border-slate-300 p-4 dark:border-white/15">
          <h2 className="text-sm font-black text-slate-700 dark:text-slate-200">即將推出</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{GUIDE_UPCOMING.join('、')}。</p>
        </section>
      )}

      <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">
        推播通知與加到手機主畫面的教學在 <Link href="/notifications/guide" className="font-semibold text-cyan-700 hover:underline dark:text-cyan-300">通知教學</Link>。教學有寫錯或想看別的主題，歡迎用
        <Link href="/feedback" className="font-semibold text-cyan-700 hover:underline dark:text-cyan-300"> 意見反映</Link> 告訴我們。
      </p>
    </GuideShell>
  )
}
