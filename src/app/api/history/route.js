import { withApi } from '@/lib/server/handler'
import { getHistoryOverview } from '@/lib/server/domains/standings'

// 歷史賽季總覽：我參加過的歷史聯盟（網站管理員可看全部）依賽季分組，加上跨賽季的個人成績。
//   GET ?includeTest=1（只有管理員有效）：一併列出測試聯盟
export const GET = withApi(
  async (request, _context, { userId }) => getHistoryOverview(userId, new URL(request.url).searchParams.get('includeTest') === '1'),
  { access: 'session', label: 'history 總覽', fallback: '讀取歷史賽季失敗' },
)
