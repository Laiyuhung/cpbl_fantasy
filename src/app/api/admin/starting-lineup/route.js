import { withApi } from '@/lib/server/handler'
import { getStartingLineup, saveStartingLineup, deleteStartingLineup } from '@/lib/server/domains/adminCpbl'

// 後台先發打序。只有網站管理員。
//   GET    ?date=&game_no=   → { data, games }（有 game_no 只回那一場，雙重賽分開；games 是當天的比賽清單）
//   POST   { date, team, game_no?, lineup: [{ batting_no, player_id }] } → { inserted }（取代這一場這一隊原本的）
//   DELETE { date, team, game_no? } → {}
const opts = (method) => ({ access: 'siteAdmin', label: `Starting Lineup ${method}`, showRaw: true })

export const GET = withApi(async (request) => {
  const q = new URL(request.url).searchParams
  return getStartingLineup(q.get('date'), q.get('game_no'))
}, opts('GET'))

export const POST = withApi(async (request) => saveStartingLineup(await request.json()), opts('POST'))

export const DELETE = withApi(async (request) => deleteStartingLineup(await request.json()), opts('DELETE'))
