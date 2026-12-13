import 'server-only'
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule';
import { getTaiwanDateString } from '@/lib/shared/taiwanDate';

// light：只要聯盟名單與狀態（側欄用），不查戰績／對戰／對手（stats、matchup 一律為 null），省下 4 個查詢
export async function getManagerLeagues(supabase, userId, { light = false } = {}) {
  const { data: leagueMembers, error: membersError } = await supabase
    .from('league_members')
    .select(`
      league_id,
      nickname,
      role,
      league_settings (
        league_id,
        league_name,
        live_draft_time,
        league_statuses (
          status
        )
      )
    `)
    .eq('manager_id', userId);

  if (membersError) {
    throw new Error(`讀取聯盟列表失敗：${membersError.message}`);
  }

  const activeStatuses = ['in season', 'post-draft & pre-season', 'playoffs', 'finished'];
  const statusOf = (member) => {
    const statusData = member.league_settings?.league_statuses;
    return (Array.isArray(statusData) ? statusData[0]?.status : statusData?.status) || 'unknown';
  };

  // 批次查詢：所有進行中的聯盟一次取完，再在 JS 分組（查詢數固定 4 個，不隨聯盟數成長；
  // 原本每個聯盟循序 5 個查詢，3 個聯盟 = 15 個）
  const activeIds = light ? [] : (leagueMembers || []).filter((m) => activeStatuses.includes(statusOf(m))).map((m) => m.league_id);
  const standingBy = new Map();   // `${league_id}:${manager_id}` → 排名列（和 .single() 一樣：同一人同一聯盟剛好一列才算）
  const scheduleBy = new Map();   // league_id → 賽程（依週次）
  const matchupsBy = new Map();   // league_id → 我的對戰（週次由新到舊）
  const nicknameBy = new Map();   // `${league_id}:${manager_id}` → nickname
  if (activeIds.length > 0) {
    const [standingsRes, scheduleRes, matchupsRes, nicknamesRes] = await Promise.all([
      supabase.from('v_league_standings').select('league_id, manager_id, rank, wins, losses, ties, win_pct').in('league_id', activeIds),
      supabase.from('league_schedule').select('league_id, week_number, week_start, week_end').in('league_id', activeIds).order('week_number', { ascending: true }),
      supabase.from('league_matchups').select('league_id, score_a, score_b, manager_id_a, manager_id_b, week_number')
        .in('league_id', activeIds).or(`manager_id_a.eq.${userId},manager_id_b.eq.${userId}`).order('week_number', { ascending: false }),
      supabase.from('league_members').select('league_id, manager_id, nickname').in('league_id', activeIds),
    ]);
    const counts = new Map();
    for (const r of standingsRes.data || []) {
      const key = `${r.league_id}:${r.manager_id}`;
      counts.set(key, (counts.get(key) || 0) + 1);
      standingBy.set(key, r);
    }
    for (const [key, n] of counts) if (n !== 1) standingBy.delete(key);
    const push = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
    for (const r of scheduleRes.data || []) push(scheduleBy, r.league_id, r);
    for (const r of matchupsRes.data || []) push(matchupsBy, r.league_id, r);
    const nickCounts = new Map();
    for (const r of nicknamesRes.data || []) {
      const key = `${r.league_id}:${r.manager_id}`;
      nickCounts.set(key, (nickCounts.get(key) || 0) + 1);
      nicknameBy.set(key, r.nickname);
    }
    for (const [key, n] of nickCounts) if (n !== 1) nicknameBy.delete(key);
  }
  const pickStanding = (leagueId, managerId, withPct) => {
    const r = standingBy.get(`${leagueId}:${managerId}`);
    if (!r) return null;
    const out = { rank: r.rank, wins: r.wins, losses: r.losses, ties: r.ties };
    if (withPct) out.win_pct = r.win_pct;
    return out;
  };

  const enrichedLeagues = (leagueMembers || []).map((member) => {
    const leagueId = member.league_id;
    const status = statusOf(member);

    let stats = null;
    let currentMatchup = null;

    if (!light && activeStatuses.includes(status)) {
      stats = pickStanding(leagueId, userId, true);

      const schedule = scheduleBy.get(leagueId) || [];

      // 週次與「是否已過」一律用台灣日期字串比對（week_start／week_end 是日期，不要再轉成時間加 8 小時，否則每週開始當天 00:00–08:00 會對不到任何一週）
      const taiwanToday = getTaiwanDateString();
      const currentWeekNumber = getCurrentWeekFromSchedule(schedule);

      const userMatchups = matchupsBy.get(leagueId) || [];

      let targetMatchupData = null;

      if (userMatchups.length > 0) {
        if (status === 'post-draft & pre-season') {
          targetMatchupData = userMatchups.find((m) => m.week_number === 1);
        } else if (status === 'in season') {
          targetMatchupData = userMatchups.find((m) => m.week_number === currentWeekNumber);
        } else if (status === 'playoffs' || status === 'post-season') {
          targetMatchupData = userMatchups.find((m) => m.week_number === currentWeekNumber);
        } else if (status === 'finished') {
          targetMatchupData = userMatchups[0];
        }

        if (!targetMatchupData) {
          targetMatchupData = userMatchups.reduce((prev, curr) => {
            return Math.abs(curr.week_number - currentWeekNumber) < Math.abs(prev.week_number - currentWeekNumber) ? curr : prev;
          });
        }

        if (!targetMatchupData) {
          targetMatchupData = userMatchups[0];
        }
      }

      if (targetMatchupData) {
        const isManagerA = targetMatchupData.manager_id_a === userId;
        const opponentId = isManagerA ? targetMatchupData.manager_id_b : targetMatchupData.manager_id_a;

        let opponentName = 'Unknown';
        let opponentStats = null;

        if (opponentId) {
          const nickname = nicknameBy.get(`${leagueId}:${opponentId}`);
          if (nickname !== undefined) opponentName = nickname;
          opponentStats = pickStanding(leagueId, opponentId, false);
        } else {
          opponentName = 'Bye';
        }

        const matchupWeekSchedule = schedule.find((w) => w.week_number === targetMatchupData.week_number);
        const isPastWeek = matchupWeekSchedule
          ? taiwanToday > String(matchupWeekSchedule.week_end).slice(0, 10)
          : false;

        currentMatchup = {
          myScore: isManagerA ? (targetMatchupData.score_a || 0) : (targetMatchupData.score_b || 0),
          opponentScore: isManagerA ? (targetMatchupData.score_b || 0) : (targetMatchupData.score_a || 0),
          opponentName,
          opponentStats,
          week: targetMatchupData.week_number,
          isPastWeek,
        };
      }
    }

    return {
      league_id: member.league_id,
      league_name: member.league_settings?.league_name || '未命名聯盟',
      nickname: member.nickname,
      role: member.role,
      status,
      draft_time: member.league_settings?.live_draft_time,
      stats,
      matchup: currentMatchup,
    };
  });

  // 續開過的舊聯盟：如果我也在新聯盟裡，側欄只留新的（舊的看歷史賽季就好）。
  // renewed_from 欄位要執行 20270107 才有；還沒有時查詢會錯，直接略過。
  let result = enrichedLeagues;
  const ids = enrichedLeagues.map((l) => l.league_id);
  if (ids.length > 1) {
    const { data: renewedRows, error: renewedErr } = await supabase.from('league_settings').select('renewed_from').in('league_id', ids).not('renewed_from', 'is', null);
    if (!renewedErr && renewedRows?.length) {
      const superseded = new Set(renewedRows.map((r) => r.renewed_from));
      result = enrichedLeagues.filter((l) => !superseded.has(l.league_id));
    }
  }

  // 已結束、還沒續開的聯盟：標上賽季年度（例如 2026），免得跟之後續開的新賽季搞混
  const finishedIds = result.filter((l) => l.status === 'finished').map((l) => l.league_id);
  if (finishedIds.length > 0) {
    const { data: lastWeeks } = await supabase.from('league_schedule').select('league_id, week_start').in('league_id', finishedIds).order('week_start', { ascending: false }).limit(5000);
    const yearOf = new Map();
    for (const w of lastWeeks || []) if (!yearOf.has(w.league_id)) yearOf.set(w.league_id, Number(String(w.week_start).slice(0, 4)));
    result = result.map((l) => (yearOf.has(l.league_id) ? { ...l, season_year: yearOf.get(l.league_id) } : l));
  }

  return result;
}
