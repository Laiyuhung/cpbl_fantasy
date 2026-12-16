import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { manualIngest } from '@/lib/server/cpblIngest'
import { usingScrapeDo } from '@/lib/server/cpblLive'
import { kindCodeOf } from '@/lib/shared/cpblScheduleTables'
import { buildTeamText } from '@/lib/server/cpblBoxText'
import { friendlyError } from '@/lib/shared/apiError'

// 後台「數據登錄」一鍵帶入官網數據。
//   POST { game_uuid, refresh? }   game_uuid＝賽程表（cpbl_schedule）那一場
//   1. 一律走 Scrape.do 向官網抓這一場（每次扣 10 credits；未啟用 Scrape.do 時回 503，不直連官網）
//   2. 走和排程／後台抓取同一條路（cpblIngest.manualIngest：Scrape.do 台灣家用 IP、斷路器、
//      8 秒冷卻）抓一場進資料庫，再從資料庫讀
//   3. 整理成登錄頁貼上框吃的文字（客隊、主隊各一段）與比分回傳；寫入資料庫仍由登錄頁原本的流程做（預覽 → 確認 → 登錄）
//   · 只有網站管理員。比賽還沒結束也會回傳目前的數據，但 finished 為 false，登錄頁會提醒。
// 官網寫「統一7-ELEVEn獅」，賽程表／資料庫寫「統一獅」：比對前先統一成同一個名稱
const canon = (n) => (String(n || '').includes('統一') ? '統一獅' : String(n || '').trim())

export async function POST(request) {
  const { errorResponse } = await requireSiteAdmin()
  if (errorResponse) return errorResponse
  try {
    const { game_uuid: gameUuid, refresh = true } = await request.json().catch(() => ({}))
    if (!gameUuid) return NextResponse.json({ success: false, error: '請先選擇比賽' }, { status: 400 })

    const { data: game, error: gameErr } = await supabaseAdmin
      .from('cpbl_schedule')
      .select('uuid, date, game_no, stage, major_game, away, home, is_postponed')
      .eq('uuid', gameUuid)
      .maybeSingle()
    if (gameErr) throw gameErr
    if (!game) return NextResponse.json({ success: false, error: '賽程表找不到這場比賽' }, { status: 404 })
    if (game.is_postponed) return NextResponse.json({ success: false, error: '這場是延賽，官網的數據在補賽那一場' }, { status: 400 })

    const season = Number(String(game.date).slice(0, 4))
    const kindCode = kindCodeOf(game)
    const gameNo = Number(game.game_no)
    const readStored = async () => {
      const { data, error } = await supabaseAdmin
        .from('cpbl_game_boxscores')
        .select('data, finished, fetched_at')
        .eq('season', season).eq('kind_code', kindCode).eq('game_no', gameNo)
        .maybeSingle()
      if (error) throw error
      return data
    }

    let stored = await readStored()
    let source = 'db'
    let fetchMeta = null
    // 一律走 Scrape.do 向官網抓（每次扣 10 credits）；refresh === false 才允許直接用資料庫現有的
    if (refresh !== false && !usingScrapeDo()) {
      return NextResponse.json({ success: false, error: '尚未啟用 Scrape.do（需設定 CPBL_FETCH_VIA=scrapedo 與 SCRAPE_DO_TOKEN 並重啟伺服器）' }, { status: 503 })
    }
    if (!stored?.data || refresh !== false) {
      const { status, ...result } = await manualIngest(supabaseAdmin, { season, kindCode, gameNo }, { usageSource: 'admin_cpbl_import' })
      if (result.outcome !== 'ok') {
        return NextResponse.json({ success: false, error: friendlyError(result, '從官網取得數據失敗', true), outcome: result.outcome, blockedUntil: result.blockedUntil || null }, { status: status || 502 })
      }
      fetchMeta = { via: result.via || null, elapsedMs: result.elapsedMs ?? null }
      stored = await readStored()
      source = 'fetched'
    }
    if (!stored?.data) return NextResponse.json({ success: false, error: '官網目前沒有這場比賽的數據' }, { status: 404 })

    const box = stored.data
    const minor = kindCode === 'D'
    const away = buildTeamText(box, 'away', { minor })
    const home = buildTeamText(box, 'home', { minor })

    // 官網的客隊／主隊要和賽程表一致，不一致代表場次對錯了，不要帶入
    if (canon(away.team) !== canon(game.away) || canon(home.team) !== canon(game.home)) {
      return NextResponse.json({ success: false, error: `官網這場是 ${away.team} @ ${home.team}，和選的比賽（${game.away} @ ${game.home}）不一致，請確認場次` }, { status: 409 })
    }

    // 之後登錄、比對「是否已登錄」都用賽程表的隊名；貼上框文字開頭的隊名登錄頁也認得官網寫法
    away.team = game.away
    home.team = game.home
    return NextResponse.json({
      success: true,
      source,
      fetch: fetchMeta,
      finished: !!stored.finished,
      statusText: box.statusText || null,
      fetchedAt: stored.fetched_at || null,
      awayScore: away.runs,
      homeScore: home.runs,
      teams: { away, home },
    })
  } catch (err) {
    console.error('[stats-entry cpbl-import] 失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '帶入官網數據失敗', true) }, { status: 500 })
  }
}
