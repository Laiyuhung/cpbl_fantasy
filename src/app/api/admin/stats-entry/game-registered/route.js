import { withApi } from '@/lib/server/handler'
import { getGameRegistered } from '@/lib/server/domains/adminCpbl'

// 後台數據登錄：某天某場已登錄的打擊／投球數據，依球員「比賽那天」所屬球隊分組。只有網站管理員。
//   GET ?date=&away=&home=&is_major=true|false → { batting_by_team, pitching_by_team }
export const GET = withApi(async (request) => {
  const q = new URL(request.url).searchParams
  return getGameRegistered({ date: q.get('date'), away: q.get('away'), home: q.get('home'), is_major: q.get('is_major') })
}, { access: 'siteAdmin', label: 'stats-entry/game-registered', fallback: '伺服器發生錯誤', showRaw: true })
