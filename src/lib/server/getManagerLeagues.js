import 'server-only'
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule';
import { getTaiwanDateString } from '@/lib/shared/taiwanDate';

export async function getManagerLeagues(supabase, userId) {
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

  const enrichedLeagues = await Promise.all((leagueMembers || []).map(async (member) => {
    const leagueId = member.league_id;
    const statusData = member.league_settings?.league_statuses;
    const status = (Array.isArray(statusData) ? statusData[0]?.status : statusData?.status) || 'unknown';

    let stats = null;
    let currentMatchup = null;

    const activeStatuses = ['in season', 'post-draft & pre-season', 'playoffs', 'finished'];

    if (activeStatuses.includes(status)) {
      const { data: standing } = await supabase
        .from('v_league_standings')
        .select('rank, wins, losses, ties, win_pct')
        .eq('league_id', leagueId)
        .eq('manager_id', userId)
        .single();

      if (standing) stats = standing;

      const { data: schedule } = await supabase
        .from('league_schedule')
        .select('week_number, week_start, week_end')
        .eq('league_id', leagueId)
        .order('week_number', { ascending: true });

      // 週次與「是否已過」一律用台灣日期字串比對（week_start／week_end 是日期，不要再轉成時間加 8 小時，否則每週開始當天 00:00–08:00 會對不到任何一週）
      const taiwanToday = getTaiwanDateString();
      const currentWeekNumber = getCurrentWeekFromSchedule(schedule);

      const { data: userMatchups } = await supabase
        .from('league_matchups')
        .select(`
          score_a,
          score_b,
          manager_id_a,
          manager_id_b,
          week_number
        `)
        .eq('league_id', leagueId)
        .or(`manager_id_a.eq.${userId},manager_id_b.eq.${userId}`)
        .order('week_number', { ascending: false });

      let targetMatchupData = null;

      if (userMatchups && userMatchups.length > 0) {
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
          const { data: opponentMember } = await supabase
            .from('league_members')
            .select('nickname')
            .eq('league_id', leagueId)
            .eq('manager_id', opponentId)
            .single();

          if (opponentMember) opponentName = opponentMember.nickname;

          const { data: oppStanding } = await supabase
            .from('v_league_standings')
            .select('rank, wins, losses, ties')
            .eq('league_id', leagueId)
            .eq('manager_id', opponentId)
            .single();

          if (oppStanding) opponentStats = oppStanding;
        } else {
          opponentName = 'Bye';
        }

        const matchupWeekSchedule = schedule?.find((w) => w.week_number === targetMatchupData.week_number);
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
  }));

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
