// 計算聯盟周次
export const generateLeagueSchedule = (startScoringOn, playoffsStart, playoffsType) => {
  const schedule = [];
  const maxWeeks = 23; // 总共可用周次（week_id 1-23）
  const reservedWeek = 23; // 保留周（补赛周）
  const maxRegularAndPlayoff = 21; // 例行赛+季后赛不能超过21周（留1周给补赛）

  // 解析日期 (格式: YYYY.M.D)
  const parseDate = (dateStr) => {
    if (!dateStr) return null;
    const parts = dateStr.split('.');
    if (parts.length !== 3) return null;
    return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  };

  const startDate = parseDate(startScoringOn);
  if (!startDate) return { schedule: [], error: null };

  let weekNumber = 1;
  let currentDate = new Date(startDate);

  // 計算例行賽周次
  const playoffDate = parseDate(playoffsStart);
  const endDate = playoffDate || new Date(startDate.getFullYear(), 8, 30);

  while (currentDate < endDate && weekNumber < reservedWeek) {
    const weekStart = new Date(currentDate);
    const weekEnd = new Date(currentDate);
    weekEnd.setDate(weekEnd.getDate() + 6);

    if (playoffDate && weekEnd >= playoffDate) {
      weekEnd.setTime(playoffDate.getTime() - 86400000);
    }

    schedule.push({
      week_number: weekNumber,
      week_type: 'regular_season',
      week_label: `Week ${weekNumber}`,
      week_start: weekStart.toISOString().split('T')[0],
      week_end: weekEnd.toISOString().split('T')[0],
    });

    weekNumber++;
    currentDate.setDate(currentDate.getDate() + 7);

    if (playoffDate && currentDate >= playoffDate) {
      break;
    }
  }

  const regularSeasonWeeks = schedule.length;

  // 計算季後賽周次
  if (playoffsStart && playoffsType && playoffsType !== 'No playoffs') {
    const teamsMatch = playoffsType.match(/^(\d+) teams/);
    const weeksMatch = playoffsType.match(/(\d+) weeks?$/);
    const playoffTeams = teamsMatch ? parseInt(teamsMatch[1]) : 0;
    const playoffWeeks = weeksMatch ? parseInt(weeksMatch[1]) : 0;

    let playoffLabels = [];
    if (playoffTeams === 2) {
      playoffLabels = ['Final'];
    } else if (playoffTeams === 4) {
      playoffLabels = ['Semifinal', 'Final'];
    } else if (playoffTeams >= 5 && playoffTeams <= 8) {
      playoffLabels = ['Quarterfinal', 'Semifinal', 'Final'];
    }

    // 在季后赛前插入补赛周
    if (weekNumber < reservedWeek) {
      schedule.push({
        week_number: weekNumber,
        week_type: 'makeup',
        week_label: 'Makeup Week',
        week_start: playoffDate.toISOString().split('T')[0],
        week_end: new Date(playoffDate.getTime() + 6 * 86400000).toISOString().split('T')[0],
      });
      weekNumber++;
    }

    let playoffCurrentDate = new Date(playoffDate);
    playoffCurrentDate.setDate(playoffCurrentDate.getDate() + 7); // 跳过补赛周

    for (let i = 0; i < playoffWeeks; i++) {
      // 检查是否会超过保留周
      if (weekNumber >= reservedWeek) {
        return {
          schedule: [],
          error: `❌ 季後賽設定的週數太多！季後賽會超過第 ${reservedWeek - 1} 週。請減少季後賽週數或縮短例行賽週數。目前設定：例行賽 ${regularSeasonWeeks} 週 + 補賽週 1 週 + 季後賽 ${playoffWeeks} 週 = ${regularSeasonWeeks + 1 + playoffWeeks} 週（上限 ${maxRegularAndPlayoff} 週）`
        };
      }

      const weekStart = new Date(playoffCurrentDate);
      const weekEnd = new Date(playoffCurrentDate);
      weekEnd.setDate(weekEnd.getDate() + 6);

      schedule.push({
        week_number: weekNumber,
        week_type: 'playoffs',
        week_label: playoffLabels[i] || `Playoff Week ${i + 1}`,
        week_start: weekStart.toISOString().split('T')[0],
        week_end: weekEnd.toISOString().split('T')[0],
      });

      weekNumber++;
      playoffCurrentDate.setDate(playoffCurrentDate.getDate() + 7);
    }
  }

  // 檢查總周次是否超過限制
  const totalWeeks = schedule.length;
  if (totalWeeks > maxRegularAndPlayoff) {
    return {
      schedule: [],
      error: `❌ 賽程設定超過上限！總週數為 ${totalWeeks} 週，上限為 ${maxRegularAndPlayoff} 週（第 ${reservedWeek} 週必須保留作為補賽週）。請調整例行賽或季後賽的設定。`
    };
  }

  return { schedule, error: null };
};
