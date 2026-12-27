// 頁面上的「？」教學連結：直達使用教學的對應段落（目標見 src/lib/shared/guideLinks.js）。
// 一律在新分頁開啟：選秀室、建立聯盟表單這類頁面不能因為看教學而離開。純伺服器／前端都能用，沒有狀態。
import { GUIDE_LINKS, guideLinkHref } from '@/lib/shared/guideLinks'

export default function GuideHelpLink({ topic, variant = 'icon', className = '' }) {
  const info = GUIDE_LINKS[topic]
  const href = guideLinkHref(topic)
  if (!info || !href) return null
  const text = `查看使用教學：${info.label}`
  if (variant === 'text') {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" aria-label={text} data-testid={`guide-help-${topic}`}
        className={`text-xs font-semibold text-cyan-700 hover:underline dark:text-cyan-300 ${className}`}>
        看教學 ↗
      </a>
    )
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={text} title={text} data-testid={`guide-help-${topic}`}
      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-cyan-300 bg-cyan-50 text-xs font-black leading-none text-cyan-700 hover:bg-cyan-100 dark:border-cyan-400/30 dark:bg-cyan-500/10 dark:text-cyan-300 dark:hover:bg-cyan-500/20 ${className}`}>
      ?
    </a>
  )
}
