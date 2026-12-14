import 'server-only'
import { cleanPlayerName } from '@/lib/shared/derivedStats'
// 「官網數據」來源：把某一天的 cpbl_game_boxscores（爬官網的逐局資料）轉成和 batting_stats／pitching_stats 同樣欄位的資料列，
// 讓 /roster 的每日數據、合計、本週 IP 可以切換成用官網資料計算（欄位名稱本來就和資料庫一致，其餘計算邏輯不用改）。
// 球員對應：官網的 playerCode 不是資料庫的 player_id，所以用「球隊＋姓名」對 player_list；模擬資料的 playerCode 本身就是 player_id（uuid）。
import supabaseAdmin from '@/lib/server/supabaseAdmin';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const canonTeam = (n) => (String(n || '').includes('統一') ? '統一獅' : String(n || '').trim());
export const cleanName = cleanPlayerName;

const toNumber = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** 某天一軍（kind_code A）已有資料的官網比賽。 */
async function loadBoxes(date) {
  const { data, error } = await supabaseAdmin
    .from('cpbl_game_boxscores')
    .select('game_no, data')
    .eq('kind_code', 'A')
    .eq('game_date', date);
  if (error) throw new Error(error.message);
  return (data || []).filter((b) => b.data && Array.isArray(b.data.batters));
}

async function loadPlayerIndex(teams) {
  if (teams.length === 0) return new Map();
  const { data, error } = await supabaseAdmin
    .from('player_list')
    .select('player_id, name, team')
    .in('team', teams);
  if (error) throw new Error(error.message);
  const index = new Map();
  for (const p of data || []) index.set(`${p.team}|${cleanName(p.name)}`, p.player_id);
  return index;
}

/**
 * @param {string} date 'YYYY-MM-DD'
 * @returns {Promise<{ batting: object[], pitching: object[] }>} 欄位與 batting_stats／pitching_stats 相同（含 player_id、name、game_date、is_major）
 */
export async function loadBoxscoreRows(date) {
  const boxes = await loadBoxes(date);
  const teams = [...new Set(boxes.flatMap((b) => [canonTeam(b.data.away?.teamName), canonTeam(b.data.home?.teamName)]).filter(Boolean))];
  const index = await loadPlayerIndex(teams);

  const sideTeam = (box, visitingHomeType) => canonTeam(visitingHomeType === 1 ? box.data.away?.teamName : box.data.home?.teamName);
  const idOf = (team, p) => (UUID_RE.test(String(p.playerCode || '')) ? p.playerCode : index.get(`${team}|${cleanName(p.name)}`) || null);

  const batting = [];
  const pitching = [];
  for (const box of boxes) {
    for (const b of box.data.batters || []) {
      const team = sideTeam(box, b.visitingHomeType);
      batting.push({
        player_id: idOf(team, b), name: b.name, team, game_date: date, is_major: true,
        position: (b.positions && b.positions[0]) || null,
        at_bats: toNumber(b.at_bats), runs: toNumber(b.runs), hits: toNumber(b.hits), rbis: toNumber(b.rbis),
        doubles: toNumber(b.doubles), triples: toNumber(b.triples), home_runs: toNumber(b.home_runs),
        walks: toNumber(b.walks), ibb: toNumber(b.ibb), hbp: toNumber(b.hbp), strikeouts: toNumber(b.strikeouts),
        sacrifice_bunts: toNumber(b.sacrifice_bunts), sacrifice_flies: toNumber(b.sacrifice_flies),
        stolen_bases: toNumber(b.stolen_bases), caught_stealing: toNumber(b.caught_stealing),
        double_plays: toNumber(b.double_plays), errors: toNumber(b.errors),
      });
    }
    for (const p of box.data.pitchers || []) {
      const team = sideTeam(box, p.visitingHomeType);
      pitching.push({
        player_id: idOf(team, p), name: p.name, team, game_date: date, is_major: true,
        position: p.role === 'SP' ? 'SP' : 'RP',
        // 勝敗：W／L；救援成功 SV、中繼 HLD（和登錄成績 record 欄一致，一場只記一個）
        record: p.decision || (p.save ? 'SV' : p.hold ? 'HLD' : null),
        innings_pitched: Number.parseFloat(p.innings_pitched) || 0,
        batters_faced: toNumber(p.batters_faced), pitches_thrown: toNumber(p.pitches_thrown),
        hits_allowed: toNumber(p.hits_allowed), home_runs_allowed: toNumber(p.home_runs_allowed),
        walks: toNumber(p.walks), ibb: toNumber(p.ibb), hbp: toNumber(p.hbp), strikeouts: toNumber(p.strikeouts),
        runs_allowed: toNumber(p.runs_allowed), earned_runs: toNumber(p.earned_runs), errors: toNumber(p.errors),
        complete_game: p.complete_game ? 1 : 0,
      });
    }
  }
  return { batting: batting.filter((r) => r.player_id), pitching: pitching.filter((r) => r.player_id) };
}
