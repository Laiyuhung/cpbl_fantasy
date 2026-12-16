import { withApi } from '@/lib/server/handler'
import { getStartingPitchers, saveStartingPitchers, deleteStartingPitcher } from '@/lib/server/domains/adminCpbl'

// 後台先發投手。只有網站管理員。
//   GET    ?date=                                         → { data }
//   POST   { date, pitchers: [{ team, player_id }] }      → { inserted }（取代這一天原本的，同一個交易）
//   DELETE { date, team }                                 → {}
const opts = (method) => ({ access: 'siteAdmin', label: `Starting Pitcher ${method}`, showRaw: true })

export const GET = withApi(async (request) => getStartingPitchers(new URL(request.url).searchParams.get('date')), opts('GET'))

export const POST = withApi(async (request) => saveStartingPitchers(await request.json()), opts('POST'))

export const DELETE = withApi(async (request) => deleteStartingPitcher(await request.json()), opts('DELETE'))
