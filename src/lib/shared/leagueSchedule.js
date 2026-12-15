// 聯盟賽程（league_schedule）的整理與驗證：前端可以帶自己算好的賽程進來，伺服器不能照單全收。
export const SCHEDULE_WEEK_TYPES = ['regular_season', 'makeup', 'playoffs', 'preparation']
export const MAX_SCHEDULE_WEEKS = 60

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isRealDate = (s) => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/**
 * 驗證並整理賽程列。回傳 { rows } 或 { error }。
 * 規則：1～60 週；週次是不重複的正整數；類型只能是 regular_season／makeup／playoffs／preparation（準備週，建立聯盟與修改設定的表單都會產生）；
 * 開始日與結束日是真實日期且開始不晚於結束；標籤是字串（最多 50 字）或沒有。
 */
export function normalizeSchedule(weeks) {
  if (!Array.isArray(weeks) || weeks.length === 0) return { error: '賽程是空的' }
  if (weeks.length > MAX_SCHEDULE_WEEKS) return { error: `賽程最多 ${MAX_SCHEDULE_WEEKS} 週` }
  const seen = new Set()
  const rows = []
  for (const w of weeks) {
    if (!w || typeof w !== 'object') return { error: '賽程格式不正確' }
    const no = w.week_number
    if (!Number.isInteger(no) || no < 1 || no > 200) return { error: '賽程的週次必須是正整數' }
    if (seen.has(no)) return { error: `賽程的第 ${no} 週重複` }
    seen.add(no)
    if (!SCHEDULE_WEEK_TYPES.includes(w.week_type)) return { error: `第 ${no} 週的類型不正確` }
    const start = String(w.week_start || '').slice(0, 10)
    const end = String(w.week_end || '').slice(0, 10)
    if (!isRealDate(start) || !isRealDate(end)) return { error: `第 ${no} 週的日期不正確` }
    if (start > end) return { error: `第 ${no} 週的開始日晚於結束日` }
    const label = w.week_label == null ? null : String(w.week_label)
    if (label !== null && label.length > 50) return { error: `第 ${no} 週的名稱太長` }
    rows.push({ week_number: no, week_type: w.week_type, week_start: start, week_end: end, week_label: label })
  }
  return { rows }
}

// 計算聯盟周次（前端沒帶賽程時的後備）。日期一律用 UTC 運算，結果與執行環境的時區無關。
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
    return new Date(Date.UTC(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2])));
  };

  const startDate = parseDate(startScoringOn);
  if (!startDate) return { schedule: [], error: null };

  let weekNumber = 1;
  let currentDate = new Date(startDate);

  // 計算例行賽周次
  const playoffDate = parseDate(playoffsStart);
  const endDate = playoffDate || new Date(Date.UTC(startDate.getUTCFullYear(), 8, 30));

  while (currentDate < endDate && weekNumber < reservedWeek) {
    const weekStart = new Date(currentDate);
    const weekEnd = new Date(currentDate);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);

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
    currentDate.setUTCDate(currentDate.getUTCDate() + 7);

    if (playoffDate && currentDate >= playoffDate) {
      break;
    }
  }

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
    playoffCurrentDate.setUTCDate(playoffCurrentDate.getUTCDate() + 7); // 跳过补赛周

    for (let i = 0; i < playoffWeeks; i++) {
      const weekStart = new Date(playoffCurrentDate);
      const weekEnd = new Date(playoffCurrentDate);
      weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);

      schedule.push({
        week_number: weekNumber,
        week_type: 'playoffs',
        week_label: playoffLabels[i] || `Playoff Week ${i + 1}`,
        week_start: weekStart.toISOString().split('T')[0],
        week_end: weekEnd.toISOString().split('T')[0],
      });

      weekNumber++;
      playoffCurrentDate.setUTCDate(playoffCurrentDate.getUTCDate() + 7);
    }
  }

  return { schedule };
};
