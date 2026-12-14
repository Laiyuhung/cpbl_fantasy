'use client';

// 編輯聯盟設定。送出到資料庫的內容與舊版完全相同，只有畫面重新設計。
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import PageLoader from '@/components/PageLoader';
import LeagueSettingsSections from '@/components/leagueForm/LeagueSettingsSections';
import { STATUS_LABELS, translateError } from '@/components/leagueForm/labels';
import { isDraftLocalTime, minDraftTimeLocal } from '@/lib/shared/draftSlots';
import { playoffsOrderError, checkPlayoffsFit } from '@/lib/shared/startScoringOptions';
import { TRADE_DEADLINE_OPTIONS, DEFAULT_TRADE_DEADLINE } from '@/lib/shared/tradeDeadline';
import { BATTER_STAT_CATEGORIES, PITCHER_STAT_CATEGORIES, MAX_STAT_CATEGORIES, statCategoriesError } from '@/lib/shared/statCategories';
import {
  FormHero, Chip, SectionNav, SchedulePreviewCard, ActionBar, Notice, SuccessOverlay, StateScreen, PRIMARY_BTN,
} from '@/components/leagueForm/ui';
import { getLeagueSettingsBootstrap } from '@/lib/client/leagueSettingsBootstrapClient';
import { errMsg } from '@/lib/client/clientError'

const SECTION_KEYS = ['general', 'acquisitions', 'waivers', 'trading', 'roster', 'scoring', 'playoffs', 'league'];


const cloneSettings = (settings) => JSON.parse(JSON.stringify(settings));

const baseSettings = {
  general: {
    'League Name': 'My League',
    'Draft Type': 'Live Draft',
    'Live Draft Pick Time': '1 Minute',
    'Live Draft Time': '',
    'Max Teams': '6',
    'Scoring Type': 'Head-to-Head',
  },
  acquisitions: {
    'Trade Deadline': DEFAULT_TRADE_DEADLINE,
    'Max Acquisitions per Week': '6',
  },
  waivers: {
    'Waiver Players Time': '2 days',
    'Allow non-major players from waivers or free agents to be added directly to the NA slot': 'No',
    'Post Draft Waiver Time': '1 day',
  },
  trading: {
    'Trade Review': 'League votes',
    'Trade Reject Time': '2 days',
    'Trade Reject percentage needed': '50%',
  },
  roster: {
    'Min Innings pitched per team per week': '20',
    'Foreigner On Team Limit': '4',
    'Foreigner Active Limit': '3',
    'Roster Positions': {
      'C': 1,
      '1B': 1,
      '2B': 1,
      '3B': 1,
      'SS': 1,
      'MI': 1,
      'CI': 1,
      'OF': 1,
      'LF': 1,
      'CF': 1,
      'RF': 1,
      'Util': 1,
      'SP': 1,
      'RP': 1,
      'P': 1,
      'BN': 1,
      'NA': 1,
    },
  },
  scoring: {
    'Start Scoring On': '2026.3.28',
    'Batter Stat Categories': [],
    'Pitcher Stat Categories': [],
  },
  playoffs: {
    'Playoffs': '4 teams - 2 weeks',
    'Playoffs start': '2026.9.14',
    'Playoff/ranking Tie-Breaker': 'Higher seed wins',
    'Playoff Reseeding': 'Yes',
    'Lock Eliminated Teams': 'Yes',
  },
  league: {
    'Make League Publicly Viewable': 'No',
    'Public Join Approval': 'No',
    'Invite Permissions': 'Commissioner Only',
  },
};

const settingOptions = {
  'League Name': [],
  'Draft Type': ['Live Draft'],
  'Live Draft Pick Time': ['30 Seconds', '1 Minute', '2 Minutes', '3 Minutes'],
  'Max Teams': ['4', '6', '8', '10'],
  'Scoring Type': ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points'],
  'Trade Deadline': TRADE_DEADLINE_OPTIONS, // 2027 賽季；舊聯盟目前的值不在清單內時，下面會另外列出（見 src/lib/shared/tradeDeadline.js）
  'Waiver Players Time': ['0 days', '1 day', '2 days', '3 days', '4 days', '5 days', '6 days', '7 days'],
  'Allow non-major players from waivers or free agents to be added directly to the NA slot': ['Yes', 'No'],
  'Trade Review': ['League votes', 'Commissioner reviews', 'No review'],
  'Trade Reject Time': ['1 day', '2 days', '3 days'],
  'Trade Reject percentage needed': ['10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%'],
  'Post Draft Waiver Time': ['1 day', '2 days', '3 days'],
  'Max Acquisitions per Week': ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'No maximum'],
  'Min Innings pitched per team per week': ['0', '5', '10', '15', '20', '25', '30', '35', '40', '45', '50'],
  'Foreigner On Team Limit': ['No limit', '0', '1', '2', '3', '4', '5', '6', '7'],
  'Foreigner Active Limit': ['No limit', '0', '1', '2', '3', '4', '5', '6', '7'],
  'Start Scoring On': [], // 動態：取自 schedule_week（見 /api/league-settings/start-dates）
  'Batter Stat Categories': BATTER_STAT_CATEGORIES,
  'Pitcher Stat Categories': PITCHER_STAT_CATEGORIES,
  'Playoffs': ['2 teams - 1 week', '4 teams - 2 weeks', '6 teams - 3 weeks', '8 teams - 3 weeks'],
  'Playoffs start': ['2026.8.24', '2026.8.31', '2026.9.7', '2026.9.14', '2026.9.21'],
  'Playoff/ranking Tie-Breaker': ['Higher seed wins', 'Head-to-head'],
  'Playoff Reseeding': ['Yes', 'No'],
  'Lock Eliminated Teams': ['Yes', 'No'],
  'Make League Publicly Viewable': ['Yes', 'No'],
  'Public Join Approval': ['Yes', 'No'],
  'Invite Permissions': ['Commissioner Only', 'Managers can invite'],
};


// Helper function to check if a category is average-based (incompatible with Fantasy Points)
const isAverageBasedCategory = (category) => {
  const averageCategories = [
    'Batting Average (AVG)',
    'On-base Percentage (OBP)',
    'Slugging Percentage (SLG)',
    'On-base + Slugging Percentage (OPS)',
    'Earned Run Average (ERA)',
    '(Walks + Hits)/ Innings Pitched (WHIP)',
    'Winning Percentage (WIN%)',
    'Strikeouts per Nine Innings (K/9)',
    'Walks Per Nine Innings (BB/9)',
    'Strikeout to Walk Ratio (K/BB)',
    'Hits Per Nine Innings (H/9)',
    'On-base Percentage Against (OBPA)',
  ];
  return averageCategories.includes(category);
};


// SchedulePreview 元件：根據設定值實時推算schedule_date表中的週次
function SchedulePreview({ leagueId, settings, onValidationChange, onScheduleChange, initialScheduleData = [] }) {
  const [allScheduleData, setAllScheduleData] = useState(initialScheduleData || []);
  const [scheduleValidationError, setScheduleValidationError] = useState('');
  const [filteredSchedule, setFilteredSchedule] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // 首次載入所有 schedule_date 資料
  useEffect(() => {
    if (Array.isArray(initialScheduleData) && initialScheduleData.length > 0) {
      setAllScheduleData(initialScheduleData);
      setError(null);
      setLoading(false);
      return;
    }

    const fetchAllSchedule = async () => {
      try {
        setLoading(true);
        const res = await fetch('/api/schedule-dates');
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          setError('無法載入賽程資料');
          setAllScheduleData([]);
          return;
        }

        setAllScheduleData(json.data || []);
        setError(null);
      } catch (err) {
        setError('讀取賽程時發生錯誤，請重新整理頁面');
        setAllScheduleData([]);
      } finally {
        setLoading(false);
      }
    };

    if (leagueId) {
      fetchAllSchedule();
    }
  }, [leagueId, initialScheduleData]);

  // 當設定改變時，即時篩選週次並加入季後賽推算
  useEffect(() => {
    if (!allScheduleData || allScheduleData.length === 0) {
      setFilteredSchedule([]);
      if (onScheduleChange) onScheduleChange([]);
      return;
    }

    const startScoringOn = settings?.scoring?.['Start Scoring On'];
    const playoffsStart = settings?.playoffs?.['Playoffs start'];
    const playoffsType = settings?.playoffs?.['Playoffs'];

    if (!startScoringOn) {
      setFilteredSchedule([]);
      if (onScheduleChange) onScheduleChange([]);
      return;
    }

    // 解析日期 (格式: YYYY.M.D)
    const parseDate = (dateStr) => {
      if (!dateStr || typeof dateStr !== 'string') return null;
      const parts = dateStr.split('.');
      if (parts.length !== 3) return null;

      const year = parseInt(parts[0]);
      const month = parseInt(parts[1]) - 1;
      const day = parseInt(parts[2]);

      // 檢查是否為有效數字
      if (isNaN(year) || isNaN(month) || isNaN(day)) return null;

      const date = new Date(year, month, day);
      // 檢查日期是否有效
      if (isNaN(date.getTime())) return null;

      return date;
    };

    const startDate = parseDate(startScoringOn);
    const endDate = playoffsStart ? parseDate(playoffsStart) : null;

    if (!startDate) {
      setFilteredSchedule([]);
      if (onScheduleChange) onScheduleChange([]);
      return;
    }

    // 計算季後賽週次標籤
    let playoffLabels = [];
    if (playoffsStart && playoffsType && playoffsType !== 'No playoffs') {
      const teamsMatch = playoffsType.match(/^(\d+) teams/);
      const weeksMatch = playoffsType.match(/(\d+) weeks?$/);
      const playoffTeams = teamsMatch ? parseInt(teamsMatch[1]) : 0;
      const playoffWeeks = weeksMatch ? parseInt(weeksMatch[1]) : 0;

      if (playoffTeams === 2) {
        playoffLabels = ['Final'];
      } else if (playoffTeams === 4) {
        playoffLabels = ['Semifinal', 'Final'];
      } else if (playoffTeams === 6) {
        playoffLabels = ['Quarterfinal', 'Semifinal', 'Final'];
      } else if (playoffTeams >= 8) {
        playoffLabels = ['Quarterfinal', 'Semifinal', 'Final'];
      }
    }

    // 找出補賽準備週 (季後賽開始前一週)
    const playoffStartDate = endDate;
    let makeupWeek = null;
    if (playoffStartDate && playoffLabels.length > 0) {
      makeupWeek = allScheduleData.find((week) => {
        const weekEnd = new Date(week.week_end);
        return weekEnd >= new Date(playoffStartDate.getTime() - 24 * 60 * 60 * 1000);
      });
    }

    // 篩選從 startDate 開始，但不包含補賽準備週的週次
    const regularSeasonWeeks = allScheduleData.filter((week) => {
      const weekStart = new Date(week.week_start);

      // 週次開始日期必須 >= startScoringOn
      if (weekStart < startDate) {
        return false;
      }

      // 不包含補賽準備週
      if (makeupWeek && week.week_id === makeupWeek.week_id) {
        return false;
      }

      // 如果有 playoffsStart，週次必須在季後賽前結束
      if (endDate && weekStart >= endDate) {
        return false;
      }

      return true;
    });

    // 組織最終的週次列表，計算相對週號
    let weekCounter = 1;
    const scheduleWithTypes = regularSeasonWeeks.map((week) => {
      const label = `Week ${weekCounter}`;
      const weekObj = {
        ...week,
        week_number: weekCounter,
        week_type: 'regular_season',
        week_label: label,
      };
      weekCounter++;
      return weekObj;
    });

    // 如果有季後賽，加入補賽準備週和季後賽週次
    if (playoffStartDate && playoffLabels.length > 0 && makeupWeek) {
      scheduleWithTypes.push({
        ...makeupWeek,
        week_number: weekCounter,
        week_type: 'makeup',
        week_label: 'Makeup Preparation Week',
      });
      weekCounter++;

      // 加入季後賽週次，跳過week_id=23
      const allPlayoffWeeks = allScheduleData
        .filter((week) => {
          const weekStart = new Date(week.week_start);
          // 舊表（legacy）的 week_id 23 是補賽保留週，跳過；schedule_week 的第 23 週是一般的一週
          return weekStart >= playoffStartDate && !(week.legacy && week.week_id === 23);
        })
        .slice(0, playoffLabels.length);

      allPlayoffWeeks.forEach((week, index) => {
        scheduleWithTypes.push({
          ...week,
          week_number: weekCounter,
          week_type: 'playoffs',
          week_label: playoffLabels[index] || `Playoff ${index + 1}`,
        });
        weekCounter++;
      });

      // 加入Preparation Week (在季後賽後)
      const afterPlayoffWeeks = allScheduleData
        .filter((week) => {
          const weekStart = new Date(week.week_start);
          return weekStart > new Date(allPlayoffWeeks[allPlayoffWeeks.length - 1]?.week_end || playoffStartDate);
        })
        .slice(0, 1);

      afterPlayoffWeeks.forEach((week) => {
        scheduleWithTypes.push({
          ...week,
          week_number: weekCounter,
          week_type: 'preparation',
          week_label: 'Preparation Week',
        });
        weekCounter++;
      });

      // 驗證季後賽週次是否足夠
      const weeksMatch = playoffsType.match(/(\d+) weeks?$/);
      if (weeksMatch) {
        const requiredPlayoffWeeks = parseInt(weeksMatch[1]);
        // 季後賽要放得下，而且之後一定要留 1 週準備週；放不下就不給過
        if (allPlayoffWeeks.length < requiredPlayoffWeeks || afterPlayoffWeeks.length < 1) {
          const errorMsg = allPlayoffWeeks.length < requiredPlayoffWeeks
            ? `季後賽放不下：從 ${playoffsStart} 開始只剩 ${allPlayoffWeeks.length} 週可用，但需要 ${requiredPlayoffWeeks} 週。`
            : '季後賽之後沒有可用的準備週（季後賽後一定要留 1 週準備週），請選更早的季後賽開始日。';
          setScheduleValidationError(errorMsg);
          if (onValidationChange) onValidationChange(errorMsg);
        } else {
          setScheduleValidationError('');
          if (onValidationChange) onValidationChange('');
        }
      }
    } else {
      setScheduleValidationError('');
      if (onValidationChange) onValidationChange('');
    }

    setFilteredSchedule(scheduleWithTypes);
    if (onScheduleChange) onScheduleChange(scheduleWithTypes);

  }, [allScheduleData, settings, onValidationChange]);

  if (loading) return <SchedulePreviewCard state="loading" />;
  if (error) return <SchedulePreviewCard state="error" error={error} />;
  if (!settings?.scoring?.['Start Scoring On']) return <SchedulePreviewCard state="need-start" />;
  if (filteredSchedule.length === 0) return <SchedulePreviewCard state="empty" />;
  return <SchedulePreviewCard state="ok" rows={filteredSchedule} validationError={scheduleValidationError} />;
}

const isoToLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => `${n}`.padStart(2, '0');
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hh = pad(d.getHours());
  const mm = pad(d.getMinutes());
  return `${y}-${m}-${day}T${hh}:${mm}`;
};

const mapDbToSettings = (data) => ({
  general: {
    'League Name': data.league_name ?? baseSettings.general['League Name'],
    'Draft Type': data.draft_type ?? baseSettings.general['Draft Type'],
    'Live Draft Pick Time': data.live_draft_pick_time ?? baseSettings.general['Live Draft Pick Time'],
    'Live Draft Time': isoToLocalInput(data.live_draft_time) ?? baseSettings.general['Live Draft Time'],
    'Max Teams': data.max_teams?.toString() ?? baseSettings.general['Max Teams'],
    'Scoring Type': data.scoring_type ?? baseSettings.general['Scoring Type'],
  },
  acquisitions: {
    'Trade Deadline': data.trade_end_date ?? baseSettings.acquisitions['Trade Deadline'],
    'Max Acquisitions per Week': data.max_acquisitions_per_week?.toString() ?? baseSettings.acquisitions['Max Acquisitions per Week'],
  },
  waivers: {
    'Waiver Players Time': data.waiver_players_unfreeze_time ?? baseSettings.waivers['Waiver Players Time'],
    'Allow non-major players from waivers or free agents to be added directly to the NA slot': data.allow_injured_to_injury_slot ?? baseSettings.waivers['Allow non-major players from waivers or free agents to be added directly to the NA slot'],
    'Post Draft Waiver Time': data.post_draft_players_unfreeze_time ?? baseSettings.waivers['Post Draft Waiver Time'],
  },
  trading: {
    'Trade Review': data.trade_review ?? baseSettings.trading['Trade Review'],
    'Trade Reject Time': data.trade_reject_time ?? baseSettings.trading['Trade Reject Time'],
    'Trade Reject percentage needed': data.trade_reject_percentage ?? baseSettings.trading['Trade Reject percentage needed'],
  },
  roster: {
    'Min Innings pitched per team per week': data.min_innings_pitched_per_week?.toString() ?? baseSettings.roster['Min Innings pitched per team per week'],
    'Foreigner On Team Limit': (data.foreigner_on_team_limit === null) ? 'No limit' : (data.foreigner_on_team_limit?.toString() ?? baseSettings.roster['Foreigner On Team Limit']),
    'Foreigner Active Limit': (data.foreigner_active_limit === null) ? 'No limit' : (data.foreigner_active_limit?.toString() ?? baseSettings.roster['Foreigner Active Limit']),
    'Roster Positions': data.roster_positions ?? baseSettings.roster['Roster Positions'],
  },
  scoring: {
    'Start Scoring On': data.start_scoring_on ?? baseSettings.scoring['Start Scoring On'],
    'Batter Stat Categories': data.batter_stat_categories ?? baseSettings.scoring['Batter Stat Categories'],
    'Pitcher Stat Categories': data.pitcher_stat_categories ?? baseSettings.scoring['Pitcher Stat Categories'],
  },
  playoffs: {
    'Playoffs': data.playoffs ?? baseSettings.playoffs['Playoffs'],
    'Playoffs start': data.playoffs_start ?? baseSettings.playoffs['Playoffs start'],
    'Playoff/ranking Tie-Breaker': data.playoff_tie_breaker ?? baseSettings.playoffs['Playoff/ranking Tie-Breaker'],
    'Playoff Reseeding': data.playoff_reseeding ?? baseSettings.playoffs['Playoff Reseeding'],
    'Lock Eliminated Teams': data.lock_eliminated_teams ?? baseSettings.playoffs['Lock Eliminated Teams'],
  },
  league: {
    'Make League Publicly Viewable': data.make_league_publicly_viewable ?? baseSettings.league['Make League Publicly Viewable'],
    'Public Join Approval': data.public_join_requires_approval ?? baseSettings.league['Public Join Approval'],
    'Invite Permissions': data.invite_permissions ?? baseSettings.league['Invite Permissions'],
  },
});

const EditLeagueSettingsPage = () => {
  const { leagueId } = useParams(); // Next 15：params prop 變成 Promise，用 useParams 取值
  const [settings, setSettings] = useState(() => cloneSettings(baseSettings));
  const [status, setStatus] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showDeleteMemberModal, setShowDeleteMemberModal] = useState(false);
  const [memberToDelete, setMemberToDelete] = useState(null);
  const [deletingMember, setDeletingMember] = useState(false);
  const [activeHelpKey, setActiveHelpKey] = useState(null); // State for help modal
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [currentUserRole, setCurrentUserRole] = useState('');
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [categoryWeights, setCategoryWeights] = useState({ batter: {}, pitcher: {} });
  const [hasDraftOrder, setHasDraftOrder] = useState(false);
  const [originalDraftTime, setOriginalDraftTime] = useState(''); // 載入時的選秀時間；沒改動的舊時間不用符合整點／半點
  const [startScoringOptions, setStartScoringOptions] = useState(null); // 開始計分日可選項：取自 schedule_week 對戰週前 4 週（null＝還沒載入）
  const [playoffsStartOptions, setPlayoffsStartOptions] = useState([]); // 季後賽開始日可選項：對戰週倒數第 7～倒數第 1 週
  const [weekStarts, setWeekStarts] = useState([]); // 目標賽季全部對戰週的第一天：檢查季後賽＋準備週放不放得下
  const [originalCategories, setOriginalCategories] = useState({ batter: [], pitcher: [] }); // 載入時的數據項目；沒改動就不檢查數量上限
  const [originalSeasonDates, setOriginalSeasonDates] = useState({ start: '', playoffsStart: '', playoffs: '' }); // 載入時的日期與賽制；都沒改動就不檢查
  useEffect(() => {
    let cancelled = false;
    fetch('/api/league-settings/start-dates')
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        setStartScoringOptions(j?.success && Array.isArray(j.options) ? j.options : []);
        setPlayoffsStartOptions(j?.success && Array.isArray(j.playoffsStartOptions) ? j.playoffsStartOptions : []);
        setWeekStarts(j?.success && Array.isArray(j.weekStarts) ? j.weekStarts : []);
      })
      .catch(() => { if (!cancelled) setStartScoringOptions([]); });
    return () => { cancelled = true; };
  }, []);
  const [draftOrder, setDraftOrder] = useState([]);
  const [isDraftOrderOpen, setIsDraftOrderOpen] = useState(false);
  const [scheduleData, setScheduleData] = useState([]); // Store calculated schedule
  const [draftTimeConflicts, setDraftTimeConflicts] = useState([]);
  const [bootstrapScheduleData, setBootstrapScheduleData] = useState([]);
  const [bootstrapReady, setBootstrapReady] = useState(false);

  // 要穩定的函式身分：SchedulePreview 的 effect 會依賴它們，否則每次渲染都會重跑而無限更新
  const handleScheduleValidation = useCallback((error) => {
    setScheduleError(error);
  }, []);

  const handleScheduleChange = useCallback((data) => {
    setScheduleData(data);
  }, []);

  // Check if draft order has been generated and fetch it
  useEffect(() => {
    if (bootstrapReady) {
      return;
    }

    const checkDraftOrder = async () => {
      if (!leagueId) return;

      try {
        const res = await fetch(`/api/league/${leagueId}/draft-order`);
        const json = await res.json();
        if (!res.ok || !json.success) {
          console.error('Error fetching draft order:', json.error);
          return;
        }
        setHasDraftOrder(Boolean(json.hasDraftStarted));
        if (json.draftOrder && json.draftOrder.length > 0) {
          setDraftOrder(json.draftOrder);
        } else {
          setHasDraftOrder(false);
          setDraftOrder([]);
        }
      } catch (err) {
        console.error('Error fetching draft order:', err);
      }
    };
    checkDraftOrder();
  }, [leagueId, bootstrapReady]);

  const handleSettingChange = (section, key, value) => {
    setSettings((prev) => {
      const next = { ...prev };
      next[section] = { ...prev[section], [key]: value };

      if (section === 'general' && key === 'Draft Type' && value !== 'Live Draft') {
        next.general['Live Draft Pick Time'] = '';
        next.general['Live Draft Time'] = '';
      }

      // When switching to Head-to-Head Fantasy Points, remove average-based categories
      if (section === 'general' && key === 'Scoring Type' && value === 'Head-to-Head Fantasy Points') {
        // Filter out average-based categories from batter categories
        if (Array.isArray(next.scoring['Batter Stat Categories'])) {
          next.scoring['Batter Stat Categories'] = next.scoring['Batter Stat Categories'].filter(
            cat => !isAverageBasedCategory(cat)
          );
        }
        // Filter out average-based categories from pitcher categories
        if (Array.isArray(next.scoring['Pitcher Stat Categories'])) {
          next.scoring['Pitcher Stat Categories'] = next.scoring['Pitcher Stat Categories'].filter(
            cat => !isAverageBasedCategory(cat)
          );
        }
      }

      return next;
    });
  };


  const isMultilineField = (key) => {
    return [].includes(key);
  };

  const isMultiSelectField = (key) => {
    return ['Batter Stat Categories', 'Pitcher Stat Categories'].includes(key);
  };

  const isTextField = (key) => {
    return ['League Name'].includes(key);
  };

  const isDateTimeField = (key) => key === 'Live Draft Time';

  // Validate Live Draft Time and Start Scoring On
  const validateDraftAndScoringDates = () => {
    const liveDraftTime = settings.general['Live Draft Time'];
    const startScoringOn = settings.scoring['Start Scoring On'];

    // console.log('=== Date Validation Check ===');
    // console.log('Live Draft Time (input):', liveDraftTime);
    // console.log('Start Scoring On (input):', startScoringOn);

    const errors = {
      draftTimeError: '',
      scoringDateError: ''
    };

    // Check if Start Scoring On is not in the past (Taiwan time)
    if (startScoringOn) {
      // console.log('\n--- Checking Start Scoring On (must be future date) ---');
      const parts = startScoringOn.split('.');

      if (parts.length === 3) {
        const year = parseInt(parts[0]);
        const month = parseInt(parts[1]) - 1;
        const day = parseInt(parts[2]);
        // console.log('Parsed Start Scoring On:', { year, month, day });

        // 檢查是否為有效數字
        if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
          const scoringDate = new Date(year, month, day);

          // 檢查日期是否有效
          if (!isNaN(scoringDate.getTime())) {
            // console.log('Scoring Date object:', scoringDate);
            // console.log('Scoring Date (Taiwan time):', scoringDate.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }));

            const today = new Date();
            today.setHours(0, 0, 0, 0);
            // console.log('Today (00:00:00):', today.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }));
            // console.log('Today timestamp:', today.getTime());
            // console.log('Scoring Date timestamp:', scoringDate.getTime());

            if (scoringDate <= today) {
              errors.scoringDateError = 'Start Scoring On must be a future date';
              // console.log('❌ FAIL: Start Scoring On is NOT a future date');
            } else {
              // console.log('✅ PASS: Start Scoring On is a future date');
            }
          } else {
            errors.scoringDateError = 'Start Scoring On has an invalid date';
            // console.log('❌ FAIL: Start Scoring On date is invalid');
          }
        } else {
          errors.scoringDateError = 'Start Scoring On has invalid format';
          // console.log('❌ FAIL: Start Scoring On has invalid numbers');
        }
      } else {
        errors.scoringDateError = 'Start Scoring On must be in YYYY.M.D format';
        // console.log('❌ FAIL: Start Scoring On format is incorrect');
      }
    }

    // Check if Live Draft Time is at least 2 days before Start Scoring On (Taiwan time)
    if (liveDraftTime && startScoringOn && settings.general['Draft Type'] === 'Live Draft') {
      // console.log('\n--- Checking Live Draft Time (must be at least 2 days before Start Scoring On) ---');

      // Parse Live Draft Time (local datetime-local input, treat as Taiwan time)
      const draftDateTime = new Date(liveDraftTime);

      // 檢查 draftDateTime 是否有效
      if (!isNaN(draftDateTime.getTime())) {
        // console.log('Draft DateTime object:', draftDateTime);
        // console.log('Draft DateTime (Taiwan time):', draftDateTime.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }));
        // console.log('Draft DateTime timestamp:', draftDateTime.getTime());

        // 檢查 1: Live Draft Time 必須至少是明天 0:00
        // 距離現在至少 48 小時；沒有改動的時間不檢查（已經很接近的選秀，改其他設定時不會被卡住）
        if (liveDraftTime !== originalDraftTime && liveDraftTime < minDraftTimeLocal()) {
          errors.draftTimeError = 'Live Draft Time must be at least 48 hours from now';
        }

        // 檢查 2: Live Draft Time 必須至少在 Start Scoring On 的 2 天前
        if (!errors.draftTimeError) {
          // Parse Start Scoring On (format: YYYY.M.D, treat as Taiwan time 00:00:00)
          const parts = startScoringOn.split('.');
          if (parts.length === 3) {
            const year = parseInt(parts[0]);
            const month = parseInt(parts[1]) - 1;
            const day = parseInt(parts[2]);

            if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
              const scoringDate = new Date(year, month, day);

              if (!isNaN(scoringDate.getTime())) {
                scoringDate.setHours(0, 0, 0, 0);
                // console.log('Scoring Date (00:00:00):', scoringDate.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }));

                // Calculate the latest allowed draft time (2 days before scoring date, end of day)
                const latestDraftDate = new Date(scoringDate);
                latestDraftDate.setDate(latestDraftDate.getDate() - 2);
                latestDraftDate.setHours(23, 59, 59, 999);
                // console.log('Latest Allowed Draft Date (2 days before, 23:59:59):', latestDraftDate.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }));
                // console.log('Latest Allowed Draft Date timestamp:', latestDraftDate.getTime());

                // console.log('Comparison: draftDateTime > latestDraftDate?', draftDateTime > latestDraftDate);
                // console.log('Difference in milliseconds:', draftDateTime.getTime() - latestDraftDate.getTime());
                // console.log('Difference in hours:', (draftDateTime.getTime() - latestDraftDate.getTime()) / (1000 * 60 * 60));

                if (draftDateTime > latestDraftDate) {
                  errors.draftTimeError = 'Live Draft Time must be at least 2 days before season start';
                  // console.log('❌ FAIL: Live Draft Time is TOO LATE');
                } else {
                  // console.log('✅ PASS: Live Draft Time is at least 2 days before season start');
                }
              } else {
                errors.draftTimeError = 'Start Scoring On date is invalid';
                // console.log('❌ FAIL: Start Scoring On date is invalid');
              }
            }
          }
        }
      } else {
        errors.draftTimeError = 'Live Draft Time is invalid';
        // console.log('❌ FAIL: Live Draft Time is invalid');
      }
    }

    // console.log('\n=== Validation Errors ===');
    // console.log('scoringDateError:', errors.scoringDateError || 'none');
    // console.log('draftTimeError:', errors.draftTimeError || 'none');
    // console.log('=========================\n');

    // 選秀時間只能整點或半點、且距離現在至少 48 小時（選單已限制，這裡再擋一次；沒填開季日時上面的區塊不會跑，所以也在這裡檢查）。
    // 沒有改動的舊時間不擋，才不會卡住其他設定的儲存。
    if (liveDraftTime && settings.general['Draft Type'] === 'Live Draft' && !errors.draftTimeError && liveDraftTime !== originalDraftTime) {
      if (!isDraftLocalTime(liveDraftTime)) errors.draftTimeError = 'Live Draft Time must be on the hour or half hour (:00 or :30)';
      else if (liveDraftTime < minDraftTimeLocal()) errors.draftTimeError = 'Live Draft Time must be at least 48 hours from now';
    }
    return errors;
  };

  const dateValidationErrors = validateDraftAndScoringDates();

  // 最早可選的選秀時間：現在起 48 小時後的整點／半點（台灣時間）
  const minDraftDateTime = () => minDraftTimeLocal();

  const isRosterPositions = (key) => {
    return key === 'Roster Positions';
  };

  const isFieldDisabled = (section, key) => {
    // League Name can always be edited
    if (key === 'League Name') {
      return false;
    }

    // Lock Live Draft Pick Time and Live Draft Time if draft order has been generated
    if ((key === 'Live Draft Pick Time' || key === 'Live Draft Time') && hasDraftOrder) {
      return true;
    }

    // pre-draft: no restrictions
    if (status === 'pre-draft') {
      return false;
    }

    // post-draft & pre-season: restrict specific fields
    const postDraftRestrictedFields = [
      'Draft Type',
      'Start Scoring On',
      'Live Draft Pick Time',
      'Live Draft Time',
      'Max Teams',
      'Scoring Type',
      'Post Draft Waiver Time',
      'Roster Positions',
      'Foreigner On Team Limit',
      'Foreigner Active Limit',
      'Batter Stat Categories',
      'Pitcher Stat Categories',
      'Make League Publicly Viewable',
      'Public Join Approval',
      'Invite Permissions',
    ];

    if (status === 'post-draft & pre-season') {
      return postDraftRestrictedFields.includes(key);
    }

    // in-season: restrict all fields except League Name
    // 資料庫實際存的是 'in season'（有空格），還有 playoffs／post-season／finished，都視為賽季中
    if (['in season', 'in-season', 'playoffs', 'post-season', 'finished'].includes(status)) {
      return true;
    }

    return false;
  };

  const handleMultiSelectChange = (section, key, option, checked) => {
    setSettings((prev) => {
      const current = Array.isArray(prev[section][key]) ? prev[section][key] : [];
      let next = checked
        ? Array.from(new Set([...current, option]))
        : current.filter((o) => o !== option);

      // 按照 settingOptions 中的顺序排序
      const optionsList = settingOptions[key] || [];
      if (optionsList.length > 0) {
        next = next.sort((a, b) => {
          const indexA = optionsList.indexOf(a);
          const indexB = optionsList.indexOf(b);
          return indexA - indexB;
        });
      }

      return {
        ...prev,
        [section]: {
          ...prev[section],
          [key]: next,
        },
      };
    });

    // Handle weight when in Fantasy Points mode
    if (settings.general['Scoring Type'] === 'Head-to-Head Fantasy Points') {
      const categoryType = key === 'Batter Stat Categories' ? 'batter' : 'pitcher';

      if (checked) {
        // Set default weight 1.0 when checking
        setCategoryWeights(prev => ({
          ...prev,
          [categoryType]: {
            ...prev[categoryType],
            [option]: prev[categoryType]?.[option] || 1.0,
          },
        }));
      } else {
        // Clear weight when unchecking
        setCategoryWeights(prev => {
          const updated = { ...prev };
          delete updated[categoryType][option];
          return updated;
        });
      }
    }
  };

  const handleRosterPositionChange = (position, value) => {
    let numValue = parseInt(value) || 0;

    // Enforce limits: NA max 5, others max 10
    const limit = position === 'NA' ? 5 : 10;
    if (numValue > limit) numValue = limit;
    if (numValue < 0) numValue = 0;

    setSettings((prev) => ({
      ...prev,
      roster: {
        ...prev.roster,
        'Roster Positions': {
          ...prev.roster['Roster Positions'],
          [position]: numValue,
        },
      },
    }));
  };

  const handleWeightChange = (categoryType, categoryName, weight) => {
    // Allow any input for flexibility, validation will show warning
    const numWeight = weight === '' || weight === '-' ? weight : parseFloat(weight);
    setCategoryWeights(prev => ({
      ...prev,
      [categoryType]: {
        ...prev[categoryType],
        [categoryName]: numWeight,
      },
    }));
  };

  // Validate weight value
  const validateWeight = (weight) => {
    if (weight === '' || weight === '-') return 'Weight is required';

    const num = parseFloat(weight);
    if (isNaN(num)) return 'Invalid number';
    if (num < -10 || num > 10) return 'Weight must be between -10 and 10';

    // Check decimal places
    const decimalPart = weight.toString().split('.')[1];
    if (decimalPart && decimalPart.length > 1) {
      return 'Only 1 decimal place allowed';
    }

    return null;
  };

  // Check if all weights are valid
  const hasWeightErrors = () => {
    if (settings.general['Scoring Type'] !== 'Head-to-Head Fantasy Points') {
      return false;
    }

    let hasErrors = false;
    const errors = [];

    // Check batter weights
    const batterCategories = settings.scoring['Batter Stat Categories'] || [];
    for (const category of batterCategories) {
      const weight = categoryWeights.batter?.[category];
      const error = validateWeight(weight);
      if (error) {
        hasErrors = true;
        errors.push(`[Batter] ${category}: ${error} (current value: ${weight})`);
      }
    }

    // Check pitcher weights
    const pitcherCategories = settings.scoring['Pitcher Stat Categories'] || [];
    for (const category of pitcherCategories) {
      const weight = categoryWeights.pitcher?.[category];
      const error = validateWeight(weight);
      if (error) {
        hasErrors = true;
        errors.push(`[Pitcher] ${category}: ${error} (current value: ${weight})`);
      }
    }

    if (hasErrors) {
      console.log('❌ Weight Validation Errors:');
      errors.forEach(err => console.log('  -', err));
    }

    return hasErrors;
  };

  const validateForeignerLimits = (teamLimit, activeLimit) => {
    // Treat "No limit" as Infinity, numbers as integers
    const parseLimit = (limit) => {
      if (limit === 'No limit') return Infinity;
      const parsed = parseInt(limit, 10);
      return isNaN(parsed) ? 0 : parsed;
    };

    const team = parseLimit(teamLimit);
    const active = parseLimit(activeLimit);

    if (active > team) {
      return 'Foreigner Active Limit MUST be <= Foreigner On Team Limit';
    }
    return null;
  };

  const validateSettings = () => {
    const errors = [];

    // Validate League Name
    if (!settings.general['League Name'] || settings.general['League Name'].trim() === '') {
      errors.push('❌ League Name is required');
    }

    // Validate Max Teams
    if (!settings.general['Max Teams']) {
      errors.push('❌ Max Teams is required');
    }

    // Validate Scoring Type
    if (!settings.general['Scoring Type']) {
      errors.push('❌ Scoring Type is required');
    }

    // Validate Draft Type
    if (!settings.general['Draft Type']) {
      errors.push('❌ Draft Type is required');
    }

    // Validate Live Draft fields when Draft Type is Live Draft
    if (settings.general['Draft Type'] === 'Live Draft') {
      if (!settings.general['Live Draft Pick Time']) {
        errors.push('❌ Live Draft Pick Time is required');
      }
      if (!settings.general['Live Draft Time']) {
        errors.push('❌ Live Draft Time is required');
      }
      if (draftTimeConflicts.length > 0) {
        errors.push('❌ Draft time conflict: at most 2 leagues can draft in the same time slot');
      }
    }

    // Validate Trade Deadline
    if (!settings.acquisitions['Trade Deadline']) {
      errors.push('❌ Trade Deadline is required');
    }

    // Validate Max Acquisitions per Week
    if (!settings.acquisitions['Max Acquisitions per Week']) {
      errors.push('❌ Max Acquisitions per Week is required');
    }

    // Validate Waiver Players Time
    if (!settings.waivers['Waiver Players Time']) {
      errors.push('❌ Waiver Players Time is required');
    }

    // Validate Post Draft Waiver Time
    if (!settings.waivers['Post Draft Waiver Time']) {
      errors.push('❌ Post Draft Waiver Time is required');
    }

    // Validate Trade Review
    if (!settings.trading['Trade Review']) {
      errors.push('❌ Trade Review is required');
    }

    // Validate Trade Reject fields when Trade Review is not No review
    if (settings.trading['Trade Review'] !== 'No review') {
      if (!settings.trading['Trade Reject Time']) {
        errors.push('❌ Trade Reject Time is required');
      }
      if (!settings.trading['Trade Reject percentage needed']) {
        errors.push('❌ Trade Reject percentage needed is required');
      }
    }

    // Validate Min Innings pitched per team per week
    if (!settings.roster['Min Innings pitched per team per week']) {
      errors.push('❌ Min Innings pitched per team per week is required');
    }

    // Validate Foreigner Limits
    const foreignerTeamLimit = settings.roster['Foreigner On Team Limit'];
    const foreignerActiveLimit = settings.roster['Foreigner Active Limit'];

    if (!foreignerTeamLimit) {
      errors.push('❌ Foreigner On Team Limit is required');
    }
    if (!foreignerActiveLimit) {
      errors.push('❌ Foreigner Active Limit is required');
    }

    if (foreignerTeamLimit && foreignerActiveLimit) {
      const foreignerError = validateForeignerLimits(foreignerTeamLimit, foreignerActiveLimit);
      if (foreignerError) {
        errors.push(`❌ ${foreignerError}`);
      }
    }

    // Validate Roster Positions
    const nonMinorTotal = Object.entries(settings.roster['Roster Positions'])
      .filter(([pos]) => pos !== 'NA')
      .reduce((sum, [, cnt]) => sum + cnt, 0);
    const minorCount = settings.roster['Roster Positions']['NA'] || 0;

    if (nonMinorTotal > 25) {
      errors.push('❌ Active (non-NA) positions cannot exceed 25');
    }
    if (minorCount > 5) {
      errors.push('❌ NA slots cannot exceed 5');
    }
    if (nonMinorTotal === 0) {
      errors.push('❌ At least one active (non-NA) roster position is required');
    }

    // Validate Start Scoring On
    if (!settings.scoring['Start Scoring On']) {
      errors.push('❌ Start Scoring On is required');
    }

    // Validate date constraints
    const dateErrors = validateDraftAndScoringDates();
    if (dateErrors.scoringDateError) {
      errors.push(`❌ ${dateErrors.scoringDateError}`);
    }
    if (dateErrors.draftTimeError) {
      errors.push(`❌ ${dateErrors.draftTimeError}`);
    }

    // Validate Batter Stat Categories
    if (!Array.isArray(settings.scoring['Batter Stat Categories']) || settings.scoring['Batter Stat Categories'].length === 0) {
      errors.push('❌ At least one Batter Stat Category is required');
    }

    // Validate Pitcher Stat Categories
    if (!Array.isArray(settings.scoring['Pitcher Stat Categories']) || settings.scoring['Pitcher Stat Categories'].length === 0) {
      errors.push('❌ At least one Pitcher Stat Category is required');
    }
    {
      // 打者＋投手合計最多 MAX_STAT_CATEGORIES 項。項目沒有改動的舊聯盟（例如當初選了 60 項）不檢查，才不會卡住其他設定的儲存
      const b = settings.scoring['Batter Stat Categories'], p = settings.scoring['Pitcher Stat Categories'];
      const unchanged = JSON.stringify(b) === JSON.stringify(originalCategories.batter) && JSON.stringify(p) === JSON.stringify(originalCategories.pitcher);
      if (!unchanged && Array.isArray(b) && Array.isArray(p) && b.length > 0 && p.length > 0) {
        const catError = statCategoriesError(b, p);
        if (catError) errors.push(`❌ ${catError}`);
      }
    }

    // Validate Playoffs
    if (!settings.playoffs['Playoffs']) {
      errors.push('❌ Playoffs setting is required');
    }

    // Validate Playoff fields
    if (settings.playoffs['Playoffs']) {
      // Extract playoff teams count from format like "4 teams - 2 weeks"
      const playoffMatch = settings.playoffs['Playoffs'].match(/^(\d+) teams/);
      const weeksMatch = settings.playoffs['Playoffs'].match(/(\d+) weeks?$/);
      if (playoffMatch) {
        const playoffTeams = parseInt(playoffMatch[1]);
        const maxTeams = parseInt(settings.general['Max Teams']);
        if (playoffTeams > maxTeams) {
          errors.push(`❌ Playoff teams (${playoffTeams}) cannot exceed Max Teams (${maxTeams})`);
        }
      }

      if (!settings.playoffs['Playoffs start']) {
        errors.push('❌ Playoffs start date is required');
      }
      const orderError = playoffsOrderError(settings);
      if (orderError) errors.push(`❌ ${orderError}`);
      // 季後賽＋之後 1 週準備週放不進可使用的週次 → 不給過（日期和賽制都沒改動的舊聯盟不檢查）
      if (!(settings.scoring['Start Scoring On'] === originalSeasonDates.start && settings.playoffs['Playoffs start'] === originalSeasonDates.playoffsStart && settings.playoffs['Playoffs'] === originalSeasonDates.playoffs)) {
        const fitError = checkPlayoffsFit({ weekStarts, playoffsType: settings.playoffs['Playoffs'], playoffsStart: settings.playoffs['Playoffs start'], startScoringOn: settings.scoring['Start Scoring On'] });
        if (fitError) errors.push(`❌ ${fitError}`);
      }
      if (!settings.playoffs['Playoff/ranking Tie-Breaker']) {
        errors.push('❌ Playoff/ranking Tie-Breaker is required');
      }
      if (!settings.playoffs['Playoff Reseeding']) {
        errors.push('❌ Playoff Reseeding is required');
      }
      if (!settings.playoffs['Lock Eliminated Teams']) {
        errors.push('❌ Lock Eliminated Teams is required');
      }
    }

    // Validate League settings
    if (!settings.league['Make League Publicly Viewable']) {
      errors.push('❌ Make League Publicly Viewable setting is required');
    }
    if (!settings.league['Invite Permissions']) {
      errors.push('❌ Invite Permissions setting is required');
    }

    return errors;
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const payload = await getLeagueSettingsBootstrap(leagueId);

        setCurrentUserRole(payload.currentUserRole || '');

        if (!payload.isAuthorized) {
          setError(payload.error || '沒有權限：只有管理員或共同管理員可以編輯聯盟設定。');
          setIsAuthorized(false);
          return;
        }

        if (!payload.settings) {
          setError('載入聯盟設定失敗');
          setIsAuthorized(false);
          return;
        }

        setIsAuthorized(true);
        const loaded = mapDbToSettings(payload.settings);
        setSettings(loaded);
        setOriginalDraftTime(loaded.general['Live Draft Time'] || '');
        setOriginalCategories({ batter: loaded.scoring['Batter Stat Categories'] || [], pitcher: loaded.scoring['Pitcher Stat Categories'] || [] });
        setOriginalSeasonDates({ start: loaded.scoring['Start Scoring On'] || '', playoffsStart: loaded.playoffs['Playoffs start'] || '', playoffs: loaded.playoffs['Playoffs'] || '' });
        setStatus(payload.status || '');
        setCategoryWeights(payload.categoryWeights || { batter: {}, pitcher: {} });
        setBootstrapScheduleData(Array.isArray(payload.scheduleData) ? payload.scheduleData : []);
        setHasDraftOrder(Boolean(payload.hasDraftOrder));
        setDraftOrder(Array.isArray(payload.draftOrder) ? payload.draftOrder : []);
        setBootstrapReady(Boolean(payload.apiIntegrationBeta));
      } catch (err) {
        setError(errMsg(err, '載入聯盟設定失敗'));
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [leagueId]);

  const handleSave = async () => {
    const validationErrors = validateSettings();
    if (validationErrors.length > 0) {
      setSaveMessage(validationErrors.join('\n'));
      return;
    }

    setIsSaving(true);
    setSaveMessage('');

    try {
      const response = await fetch('/api/league-settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          league_id: leagueId,
          settings,
          categoryWeights: settings.general['Scoring Type'] === 'Head-to-Head Fantasy Points' ? categoryWeights : null,
          schedule: scheduleData
        }),
      });

      const result = await response.json();

      if (response.ok && result.success) {
        setShowSuccessAnimation(true);

        // 等待 2 秒后跳转到 league 页面
        setTimeout(() => {
          window.location.href = `/league/${leagueId}`;
        }, 2000);
      } else {
        setSaveMessage(`❌ 更新失敗：${result.error || '未知錯誤'}`);
      }
    } catch (err) {
      console.error('Update error:', err);
      setSaveMessage('❌ 更新失敗：網路連線異常，請檢查網路後再試一次');
    } finally {
      setIsSaving(false);
    }
  };


  if (loading) {
    return <PageLoader text="載入聯盟設定中…" />;
  }

  if (error) {
    return (
      <StateScreen
        tone="red"
        title="無法開啟聯盟設定"
        text={error}
        actionLabel="回首頁"
      />
    );
  }

  const isHidden = (section, key) =>
    (section === 'playoffs' && settings.playoffs['Playoffs'] === 'No playoffs' &&
      ['Playoffs start', 'Playoff Reseeding', 'Lock Eliminated Teams'].includes(key)) ||
    (section === 'trading' && key !== 'Trade Review' && settings.trading['Trade Review'] === 'No review') ||
    (section === 'general' && settings.general['Draft Type'] !== 'Live Draft' &&
      ['Live Draft Pick Time', 'Live Draft Time'].includes(key));

  // 開始計分日的選項來自 schedule_week；聯盟目前的值（可能是舊賽季的日期）不在清單裡時也要列出，下拉選單才不會顯示成空白
  const currentStartScoringOn = settings?.scoring?.['Start Scoring On'];
  const startOptionsList = startScoringOptions || [];
  const currentPlayoffsStart = settings?.playoffs?.['Playoffs start'];
  const withCurrent = (current, list) => (current && !list.includes(current) ? [current, ...list] : list);
  const effectiveSettingOptions = {
    ...settingOptions,
    'Start Scoring On': withCurrent(currentStartScoringOn, startOptionsList),
    'Playoffs start': withCurrent(currentPlayoffsStart, playoffsStartOptions),
    'Trade Deadline': withCurrent(settings?.acquisitions?.['Trade Deadline'], TRADE_DEADLINE_OPTIONS), // 舊聯盟的 2026 截止日不在新清單內也要列出，下拉才不會是空白
  };
  const weightErrors = hasWeightErrors();
  const saveBlocked = isSaving || scheduleError || weightErrors;
  const isSuccessMessage = saveMessage.includes('✅');
  const statusNote = {
    'pre-draft': { tone: 'info', text: '選秀前：所有設定都可以修改。' },
    'post-draft & pre-season': { tone: 'warn', text: '選秀已結束：選秀、隊伍數、計分方式、陣容、外籍球員限制等設定已鎖定，只能修改其餘項目。' },
    'in-season': { tone: 'warn', text: '賽季進行中：只能修改聯盟名稱。' },
  }[['in season', 'playoffs', 'post-season', 'finished'].includes(status) ? 'in-season' : status];

  return (
    <>
      {showSuccessAnimation && <SuccessOverlay title="聯盟設定已更新！" text="正在回到聯盟頁面…" />}

      <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
        <FormHero eyebrow="聯盟設定" title="編輯聯盟設定" subtitle="調整這個聯盟的規則。標示「已鎖定」的項目在目前階段不能再修改。">
          <Chip tone="cyan">目前階段：{STATUS_LABELS[status] || status || '未知'}</Chip>
          {hasDraftOrder && <Chip tone="amber">選秀順序已產生</Chip>}
        </FormHero>

        <div className="mt-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
          <SectionNav sectionKeys={SECTION_KEYS} />

          <div className="min-w-0 space-y-5">
            {statusNote && <Notice tone={statusNote.tone}>{statusNote.text}</Notice>}

            <LeagueSettingsSections
              settings={settings}
              sectionKeys={SECTION_KEYS}
              settingOptions={effectiveSettingOptions}
              categoryWeights={categoryWeights}
              onChange={handleSettingChange}
              onToggleCategory={handleMultiSelectChange}
              onWeightChange={handleWeightChange}
              onRosterChange={handleRosterPositionChange}
              isFieldDisabled={isFieldDisabled}
              isHidden={isHidden}
              dateErrors={dateValidationErrors}
              minDraftDateTime={minDraftDateTime}
              draftTimeConflicts={draftTimeConflicts}
              onConflicts={(conflicts) => {
                setDraftTimeConflicts(conflicts);
                // 衝突時在底部提示；換成沒有衝突的時間後把這則提示收掉（不會蓋掉其他訊息）
                const conflictMessage = '⚠️ 時間衝突：這個時段已經有 2 個聯盟選秀（同一時段最多 2 個），請改選其他時間';
                setSaveMessage((cur) => (conflicts.length > 0 ? conflictMessage : (cur === conflictMessage ? '' : cur)));
              }}
              excludeLeagueId={leagueId}
              maxCategories={MAX_STAT_CATEGORIES}
              validateWeight={validateWeight}
              isAverageBased={isAverageBasedCategory}
            />

            <SchedulePreview
              leagueId={leagueId}
              settings={settings}
              initialScheduleData={bootstrapScheduleData}
              onValidationChange={handleScheduleValidation}
              onScheduleChange={handleScheduleChange}
            />

            <ActionBar
              messages={(saveMessage || scheduleError || weightErrors) ? (
                <div className="mb-3 space-y-2">
                  {saveMessage && (
                    <Notice tone={isSuccessMessage ? 'success' : 'error'}>
                      {saveMessage.split('\n').map((line, i) => <div key={i}>{translateError(line)}</div>)}
                    </Notice>
                  )}
                  {scheduleError && <Notice tone="warn">賽程驗證有誤，無法儲存：請檢查上方的賽程預覽。</Notice>}
                  {weightErrors && <Notice tone="error">有權重不正確，無法儲存：請修正積分項目的權重。</Notice>}
                </div>
              ) : null}
            >
              <button type="button" onClick={handleSave} disabled={saveBlocked} className={PRIMARY_BTN}>
                {isSaving ? '儲存中…' : '儲存設定'}
              </button>
            </ActionBar>
          </div>
        </div>
      </div>
    </>
  );
};

export default EditLeagueSettingsPage;
