import { withApi, fail } from '@/lib/server/handler'
import { getPlayerTransfers, transferPlayer, setInitialTeam, cancelPlayerTransfer } from '@/lib/server/domains/adminCpbl'

// 球員轉隊（可指定生效日：過去、今天、未來都可以）。只有網站管理員。
//   GET    ?player_id=…                         這位球員的轉隊紀錄（由舊到新）
//   POST   { player_id, new_team, effective_date, note? }   登錄轉隊
//   POST   { player_id, release: true, note? }   設為自由球員（沒有下家，固定即日起；之後可再用轉隊簽進球隊）
//   PUT    { player_id, initial_team }          更改「初始球隊」（一開始登錄錯球隊的更正，不留轉隊紀錄）
//   DELETE ?player_id=…                         撤銷最近一次轉隊（還沒生效的、或打錯的）
// 生效日 ≤ 今天：player_list.team 馬上換；生效日在未來：到了那天才換（資料庫排程／讀取前自動補），整個系統從生效日起依新球隊顯示。
const opts = (method) => ({ access: 'siteAdmin', label: `admin/players/transfer ${method}`, showRaw: true })

// 這支 API 原本對「body 不是 JSON」回的是「格式不正確」，維持不變
const readJson = async (request) => {
  try { return { body: await request.json() } } catch { return { bad: fail(400, '格式不正確') } }
}

export const GET = withApi(async (request) => getPlayerTransfers(new URL(request.url).searchParams.get('player_id')), opts('GET'))

export const POST = withApi(async (request) => {
  const { body, bad } = await readJson(request)
  return bad || transferPlayer(body)
}, opts('POST'))

export const PUT = withApi(async (request) => {
  const { body, bad } = await readJson(request)
  return bad || setInitialTeam(body)
}, opts('PUT'))

export const DELETE = withApi(async (request) => cancelPlayerTransfer(new URL(request.url).searchParams.get('player_id')), opts('DELETE'))
