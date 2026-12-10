import { getCurrentWeekFromSchedule } from '@/lib/getCurrentWeekFromSchedule';
import { getTaiwanDateString } from '@/lib/taiwanDate';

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

  return enrichedLeagues;
}