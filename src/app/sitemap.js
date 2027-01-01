import { guideSlugs } from '@/lib/shared/guideContent'
import { SITE_URL } from '@/lib/shared/siteUrl'

// /sitemap.xml：只列公開頁（和 robots 允許抓的路徑一致）。純靜態，不連資料庫。
export default function sitemap() {
  const paths = ['/', '/public_league', '/announcements', '/guide', ...guideSlugs().map((s) => `/guide/${s}`)]
  return paths.map((p) => ({ url: `${SITE_URL}${p === '/' ? '' : p}` }))
}
