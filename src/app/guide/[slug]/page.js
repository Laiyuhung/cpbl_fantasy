import Link from 'next/link'
import { notFound } from 'next/navigation'
import GuideShell from '@/components/guide/GuideShell'
import GuideSections from '@/components/guide/GuideBlocks'
import { GUIDE_CHAPTERS, getGuideChapter, guideNeighbors } from '@/lib/shared/guideContent'

// 章節都是固定的：建置時就產生，不存在的章節一律 404
export const dynamicParams = false
export function generateStaticParams() {
  return GUIDE_CHAPTERS.map((c) => ({ slug: c.slug }))
}

export async function generateMetadata({ params }) {
  const chapter = getGuideChapter((await params).slug)
  if (!chapter) return {}
  return { title: `${chapter.title}｜使用教學`, description: chapter.summary }
}

export default async function GuideChapterPage({ params }) {
  const { slug } = await params
  const chapter = getGuideChapter(slug)
  if (!chapter) notFound()
  const { prev, next } = guideNeighbors(slug)
  const index = GUIDE_CHAPTERS.findIndex((c) => c.slug === slug) + 1

  return (
    <GuideShell crumb={chapter.title}>
      <p className="text-xs font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">第 {index} 章</p>
      <h1 className="mt-1 text-3xl font-black text-slate-900 dark:text-white">{chapter.title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{chapter.summary}</p>

      <nav aria-label="本章目錄" className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-slate-900/70">
        <p className="mb-2 text-xs font-black tracking-wide text-slate-500 dark:text-slate-400">本章內容</p>
        <ul className="space-y-1.5 text-sm">
          {chapter.sections.map((s) => (
            <li key={s.id}><a href={`#${s.id}`} className="font-semibold text-cyan-700 hover:underline dark:text-cyan-300">{s.heading}</a></li>
          ))}
        </ul>
      </nav>

      <div className="mt-8">
        <GuideSections sections={chapter.sections} />
      </div>

      <nav aria-label="上下章" className="mt-12 grid gap-3 border-t border-slate-200 pt-6 dark:border-white/10 sm:grid-cols-2">
        {prev ? (
          <Link href={`/guide/${prev.slug}`} className="rounded-2xl border border-slate-200 p-4 hover:border-cyan-400 dark:border-white/10 dark:hover:border-cyan-400/60">
            <span className="block text-xs font-bold text-slate-500 dark:text-slate-400">← 上一章</span>
            <span className="mt-0.5 block text-sm font-black text-slate-900 dark:text-white">{prev.title}</span>
          </Link>
        ) : <span />}
        {next ? (
          <Link href={`/guide/${next.slug}`} className="rounded-2xl border border-slate-200 p-4 text-right hover:border-cyan-400 dark:border-white/10 dark:hover:border-cyan-400/60 sm:col-start-2">
            <span className="block text-xs font-bold text-slate-500 dark:text-slate-400">下一章 →</span>
            <span className="mt-0.5 block text-sm font-black text-slate-900 dark:text-white">{next.title}</span>
          </Link>
        ) : (
          <Link href="/guide" className="rounded-2xl border border-slate-200 p-4 text-right hover:border-cyan-400 dark:border-white/10 dark:hover:border-cyan-400/60 sm:col-start-2">
            <span className="block text-xs font-bold text-slate-500 dark:text-slate-400">看完了</span>
            <span className="mt-0.5 block text-sm font-black text-slate-900 dark:text-white">回教學目錄</span>
          </Link>
        )}
      </nav>
    </GuideShell>
  )
}
