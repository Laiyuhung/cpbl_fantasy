'use client';

// 建立聯盟表單（一般與特別賽季共用）。送出到資料庫的內容與舊版完全相同，只有畫面重新設計。
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import LeagueSettingsSections from '@/components/leagueForm/LeagueSettingsSections';
import { translateError } from '@/components/leagueForm/labels';
import { isDraftLocalTime, minDraftTimeLocal } from '@/lib/shared/draftSlots';
import { playoffsOrderError, checkPlayoffsFit } from '@/lib/shared/startScoringOptions';
import { TRADE_DEADLINE_OPTIONS, DEFAULT_TRADE_DEADLINE } from '@/lib/shared/tradeDeadline';
import { BATTER_STAT_CATEGORIES, PITCHER_STAT_CATEGORIES, MAX_STAT_CATEGORIES, statCategoriesError } from '@/lib/shared/statCategories';
import { notify } from '@/lib/client/notice';
import RenewInvitePicker from '@/components/leagueForm/RenewInvitePicker';
import { mapRowToFormSettings, applyNewSeasonDates } from '@/lib/shared/leagueFormMap';
import {
  FormHero, SectionNav, SchedulePreviewCard, ActionBar, Notice, SuccessOverlay, StateScreen, PRIMARY_BTN, GHOST_BTN,
} from '@/components/leagueForm/ui';

const SECTION_KEYS = ['general', 'acquisitions', 'waivers', 'trading', 'roster', 'scoring', 'playoffs', 'league'];

const cloneSettings = (settings) => JSON.parse(JSON.stringify(settings));

const buildInitialSettings = (startScoring, playoffsStart = '2026.8.24') => ({
  general: {
    'League Name': '',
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
      'CI': 1,
      'MI': 1,
      'LF': 1,
      'CF': 1,
      'RF': 1,
      'OF': 1,
      'Util': 1,
      'SP': 1,
      'RP': 1,
      'P': 1,
      'BN': 1,
      'NA': 1
    },
  },
  scoring: {
    'Start Scoring On': startScoring,
    'Batter Stat Categories': [],
    'Pitcher Stat Categories': [],
  },
  playoffs: {
    'Playoffs': '4 teams - 2 weeks',
    'Playoffs start': playoffsStart,
    'Playoff/ranking Tie-Breaker': 'Higher seed wins',
    'Playoff Reseeding': 'Yes',
    'Lock Eliminated Teams': 'Yes',
  },
  league: {
    'Make League Publicly Viewable': 'No',
    'Public Join Approval': 'No',
    'Invite Permissions': 'Commissioner Only',
  },
});

const baseOptions = {
  'League Name': [],
  'Draft Type': ['Live Draft'],
  'Live Draft Pick Time': ['30 Seconds', '1 Minute', '2 Minutes', '3 Minutes'],
  'Max Teams': ['4', '6', '8', '10'],
  'Scoring Type': ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points'],
  'Trade Deadline': TRADE_DEADLINE_OPTIONS, // 2027 賽季：原本 2026 的日期換成最接近的週日（見 src/lib/shared/tradeDeadline.js）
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
  'Start Scoring On': [], // 由頁面傳入（取自 schedule_week）
  'Batter Stat Categories': BATTER_STAT_CATEGORIES,
  'Pitcher Stat Categories': PITCHER_STAT_CATEGORIES,
  'Playoffs': ['2 teams - 1 week', '4 teams - 2 weeks', '6 teams - 3 weeks', '8 teams - 3 weeks'],
  'Playoffs start': ['2026.8.10', '2026.8.17', '2026.8.24', '2026.8.31', '2026.9.7', '2026.9.14'],
  'Playoff/ranking Tie-Breaker': ['Higher seed wins', 'Head-to-head'],
  'Playoff Reseeding': ['Yes', 'No'],
  'Lock Eliminated Teams': ['Yes', 'No'],
  'Make League Publicly Viewable': ['Yes', 'No'],
  'Public Join Approval': ['Yes', 'No'],
  'Invite Permissions': ['Commissioner Only', 'Managers can invite'],
};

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

function SchedulePreview({ settings, onValidationChange, onScheduleChange }) {
  const [allScheduleData, setAllScheduleData] = useState([]);
  const [scheduleValidationError, setScheduleValidationError] = useState('');
  const [filteredSchedule, setFilteredSchedule] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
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

    fetchAllSchedule();
  }, []);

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

    const parseDate = (dateStr) => {
      if (!dateStr || typeof dateStr !== 'string') return null;
      const parts = dateStr.split('.');
      if (parts.length !== 3) return null;

      const year = parseInt(parts[0]);
      const month = parseInt(parts[1]) - 1;
      const day = parseInt(parts[2]);

      if (isNaN(year) || isNaN(month) || isNaN(day)) return null;

      const date = new Date(year, month, day);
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

    let playoffLabels = [];
    if (playoffsStart && playoffsType) {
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

    const playoffStartDate = endDate;
    let makeupWeek = null;
    if (playoffStartDate && playoffLabels.length > 0) {
      makeupWeek = allScheduleData.find((week) => {
        const weekEnd = new Date(week.week_end);
        return weekEnd >= new Date(playoffStartDate.getTime() - 24 * 60 * 60 * 1000);
      });
    }

    const regularSeasonWeeks = allScheduleData.filter((week) => {
      const weekStart = new Date(week.week_start);
      if (weekStart < startDate) return false;
      if (makeupWeek && week.week_id === makeupWeek.week_id) return false;
      if (endDate && weekStart >= endDate) return false;
      return true;
    });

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

    if (playoffStartDate && playoffLabels.length > 0 && makeupWeek) {
      scheduleWithTypes.push({
        ...makeupWeek,
        week_number: weekCounter,
        week_type: 'makeup',
        week_label: 'Makeup Preparation Week',
      });
      weekCounter++;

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

export default function CreateLeagueForm({
  defaultStartScoring,
  startScoringOptions,
  playoffsStartOptions = null, // 沒給就用預設的 8～9 月日期
  defaultPlayoffsStart = null, // 預設的季後賽開始日（沒給就用 playoffsStartOptions 的第一個）
  weekStarts = [], // 這個賽季全部對戰週的第一天（'YYYY-MM-DD'）：檢查季後賽＋準備週放不放得下
  closedAfter = null, // 例如 '2027-04-16'：超過這天就不能再建立；null 代表不設限
  renew = null, // 續開聯盟：{ league_id, settings（舊聯盟的 league_settings 列）, categoryWeights, members }；null 就是一般建立
}) {
  const router = useRouter();
  const initialSettings = useMemo(() => {
    const base = buildInitialSettings(defaultStartScoring, defaultPlayoffsStart ?? playoffsStartOptions?.[0]);
    if (!renew?.settings) return base;
    // 續開：沿用舊聯盟的規則；新賽季的日期（開始計分、季後賽、交易截止）舊值還能用就沿用，否則用預設；選秀時間留空
    return applyNewSeasonDates(
      mapRowToFormSettings(renew.settings, base),
      renew.settings,
      { startScoring: startScoringOptions, playoffsStart: playoffsStartOptions, tradeDeadline: TRADE_DEADLINE_OPTIONS },
      base,
    );
  }, [defaultStartScoring, defaultPlayoffsStart, playoffsStartOptions, startScoringOptions, renew]);
  const settingOptions = useMemo(() => ({ ...baseOptions, 'Start Scoring On': startScoringOptions, ...(playoffsStartOptions ? { 'Playoffs start': playoffsStartOptions } : {}) }), [startScoringOptions, playoffsStartOptions]);
  const [settings, setSettings] = useState(() => cloneSettings(initialSettings));
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [leagueId, setLeagueId] = useState(null);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleData, setScheduleData] = useState([]);
  const [showSuccessAnimation, setShowSuccessAnimation] = useState(false);
  const [activeHelpKey, setActiveHelpKey] = useState(null);
  const [categoryWeights, setCategoryWeights] = useState(() => (renew?.categoryWeights ? JSON.parse(JSON.stringify(renew.categoryWeights)) : { batter: {}, pitcher: {} }));
  // 續開：邀請對象（舊聯盟除了自己以外的成員，預設全選）
  const inviteCandidates = useMemo(() => {
    if (!renew?.members) return [];
    const myId = typeof document === 'undefined' ? null : document.cookie.split('; ').find((row) => row.startsWith('user_id='))?.split('=')[1];
    return renew.members.filter((m) => m.manager_id !== myId);
  }, [renew]);
  const [inviteIds, setInviteIds] = useState(() => inviteCandidates.map((m) => m.manager_id));
  const [createLeagueDisabled, setCreateLeagueDisabled] = useState(false);
  const [quotaDisabled, setQuotaDisabled] = useState(false); // New state to track if quota-specific disabling is needed
  const [draftTimeConflicts, setDraftTimeConflicts] = useState([]);

  useEffect(() => {
    const fetchCreateLeagueLock = async () => {
      try {
        const res = await fetch('/api/system-settings/create-league');
        const data = await res.json();
        if (data?.success) {
          setCreateLeagueDisabled(Boolean(data.disabled));
        }
      } catch (error) {
        console.error('Failed to fetch create league lock:', error);
      }
    };

    fetchCreateLeagueLock();
  }, []);

  useEffect(() => {
    const fetchUserQuota = async () => {
      try {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const userId = cookie?.split('=')[1];

        if (!userId) {
          setCreateLeagueDisabled(true);
          setSaveMessage('❌ 請先登入');
          return;
        }

        const response = await fetch(`/api/create_league_quota?user_id=${encodeURIComponent(userId)}`);
        const data = await response.json();

        if (response.ok && data.success) {
          if (data.quota <= 0 && !renew) { // 續開聯盟不扣額度
            // Do NOT set setCreateLeagueDisabled(true) so users can stay on page
            setQuotaDisabled(true);
            setSaveMessage(
              <div className="flex flex-col gap-1">
                <span className="font-bold">❌ 您的額度不足，無法創建聯盟。</span>
                <span>請至 <a href="https://portaly.cc/cpblfantasy" target="_blank" rel="noopener noreferrer" className="text-cyan-700 dark:text-cyan-300 underline font-bold">Portaly 購買額度</a> 即可創建。</span>
              </div>
            );
          } else {
            setQuotaDisabled(false);
            setSaveMessage('');
          }
        } else {
          setCreateLeagueDisabled(true);
          console.error('Failed to fetch user quota:', data.error);
        }
      } catch (error) {
        setCreateLeagueDisabled(true);
        console.error('Error fetching user quota:', error);
      }
    };

    fetchUserQuota();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 要穩定的函式身分：SchedulePreview 的 effect 會依賴它們，否則每次渲染都會重跑而無限更新
  const handleScheduleValidation = useCallback((error) => {
    setScheduleError(error);
  }, []);

  const handleScheduleChange = useCallback((data) => {
    setScheduleData(data);
  }, []);

  const handleSettingChange = (section, key, value) => {
    setSettings((prev) => {
      const next = { ...prev };
      next[section] = { ...prev[section], [key]: value };

      if (section === 'general' && key === 'Draft Type' && value !== 'Live Draft') {
        next.general['Live Draft Pick Time'] = '';
        next.general['Live Draft Time'] = '';
      }

      if (section === 'general' && key === 'Scoring Type' && value === 'Head-to-Head Fantasy Points') {
        if (Array.isArray(next.scoring['Batter Stat Categories'])) {
          next.scoring['Batter Stat Categories'] = next.scoring['Batter Stat Categories'].filter(
            cat => !isAverageBasedCategory(cat)
          );
        }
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

  const validateDraftAndScoringDates = () => {
    const liveDraftTime = settings.general['Live Draft Time'];
    const startScoringOn = settings.scoring['Start Scoring On'];

    const errors = {
      draftTimeError: '',
      scoringDateError: ''
    };

    if (startScoringOn) {
      const parts = startScoringOn.split('.');
      if (parts.length === 3) {
        const year = parseInt(parts[0]);
        const month = parseInt(parts[1]) - 1;
        const day = parseInt(parts[2]);

        if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
          const scoringDate = new Date(year, month, day);

          if (!isNaN(scoringDate.getTime())) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            if (scoringDate <= today) {
              errors.scoringDateError = 'Start Scoring On must be a future date';
            }
          } else {
            errors.scoringDateError = 'Start Scoring On has an invalid date';
          }
        } else {
          errors.scoringDateError = 'Start Scoring On has invalid format';
        }
      } else {
        errors.scoringDateError = 'Start Scoring On must be in YYYY.M.D format';
      }
    }

    if (liveDraftTime && startScoringOn && settings.general['Draft Type'] === 'Live Draft') {
      const draftDateTime = new Date(liveDraftTime);
      if (!isNaN(draftDateTime.getTime())) {
        if (liveDraftTime < minDraftTimeLocal()) {
          errors.draftTimeError = 'Live Draft Time must be at least 48 hours from now';
        } else if (!errors.draftTimeError) {
          const parts = startScoringOn.split('.');
          if (parts.length === 3) {
            const year = parseInt(parts[0]);
            const month = parseInt(parts[1]) - 1;
            const day = parseInt(parts[2]);

            if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
              const scoringDate = new Date(year, month, day);
              if (!isNaN(scoringDate.getTime())) {
                scoringDate.setHours(0, 0, 0, 0);
                const latestDraftDate = new Date(scoringDate);
                latestDraftDate.setDate(latestDraftDate.getDate() - 2);
                latestDraftDate.setHours(23, 59, 59, 999);

                if (draftDateTime > latestDraftDate) {
                  errors.draftTimeError = 'Live Draft Time must be at least 2 days before season start';
                }
              }
            }
          }
        }
      } else {
        errors.draftTimeError = 'Live Draft Time is invalid';
      }
    }
    // 選秀時間只能整點或半點、且距離現在至少 48 小時（選單已限制，這裡再擋一次；沒填開季日時上面的區塊不會跑，所以也在這裡檢查）
    if (liveDraftTime && settings.general['Draft Type'] === 'Live Draft' && !errors.draftTimeError) {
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

  const handleMultiSelectChange = (section, key, option, checked) => {
    setSettings((prev) => {
      const current = Array.isArray(prev[section][key]) ? prev[section][key] : [];
      let next = checked
        ? Array.from(new Set([...current, option]))
        : current.filter((o) => o !== option);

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

    if (settings.general['Scoring Type'] === 'Head-to-Head Fantasy Points') {
      const categoryType = key === 'Batter Stat Categories' ? 'batter' : 'pitcher';
      if (checked) {
        setCategoryWeights(prev => ({
          ...prev,
          [categoryType]: {
            ...prev[categoryType],
            [option]: prev[categoryType]?.[option] || 1.0,
          },
        }));
      } else {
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
    const numWeight = weight === '' || weight === '-' ? weight : parseFloat(weight);
    setCategoryWeights(prev => ({
      ...prev,
      [categoryType]: {
        ...prev[categoryType],
        [categoryName]: numWeight,
      },
    }));
  };

  const validateWeight = (weight) => {
    if (weight === '' || weight === '-') return 'Weight is required';
    const num = parseFloat(weight);
    if (isNaN(num)) return 'Invalid number';
    if (num < -10 || num > 10) return 'Weight must be between -10 and 10';
    const decimalPart = weight.toString().split('.')[1];
    if (decimalPart && decimalPart.length > 1) {
      return 'Only 1 decimal place allowed';
    }
    return null;
  };

  const validateForeignerLimits = (teamLimit, activeLimit) => {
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

  const hasWeightErrors = () => {
    if (settings.general['Scoring Type'] !== 'Head-to-Head Fantasy Points') {
      return false;
    }
    let hasErrors = false;
    const batterCategories = settings.scoring['Batter Stat Categories'] || [];
    for (const category of batterCategories) {
      const weight = categoryWeights.batter?.[category];
      const error = validateWeight(weight);
      if (error) hasErrors = true;
    }
    const pitcherCategories = settings.scoring['Pitcher Stat Categories'] || [];
    for (const category of pitcherCategories) {
      const weight = categoryWeights.pitcher?.[category];
      const error = validateWeight(weight);
      if (error) hasErrors = true;
    }
    return hasErrors;
  };

  const validateSettings = () => {
    const errors = [];
    if (!settings.general['League Name'] || settings.general['League Name'].trim() === '') {
      errors.push('❌ League Name is required');
    }
    if (!settings.general['Max Teams']) errors.push('❌ Max Teams is required');
    if (!settings.general['Scoring Type']) errors.push('❌ Scoring Type is required');
    if (!settings.general['Draft Type']) errors.push('❌ Draft Type is required');
    if (settings.general['Draft Type'] === 'Live Draft') {
      if (!settings.general['Live Draft Pick Time']) errors.push('❌ Live Draft Pick Time is required');
      if (!settings.general['Live Draft Time']) errors.push('❌ Live Draft Time is required');
      if (draftTimeConflicts.length > 0) {
        errors.push('❌ Draft time conflict: at most 2 leagues can draft in the same time slot');
      }
    }
    if (!settings.acquisitions['Trade Deadline']) errors.push('❌ Trade Deadline is required');
    if (!settings.acquisitions['Max Acquisitions per Week']) errors.push('❌ Max Acquisitions per Week is required');
    if (!settings.waivers['Waiver Players Time']) errors.push('❌ Waiver Players Time is required');
    if (!settings.waivers['Post Draft Waiver Time']) errors.push('❌ Post Draft Waiver Time is required');
    if (!settings.trading['Trade Review']) errors.push('❌ Trade Review is required');
    if (settings.trading['Trade Review'] !== 'No review') {
      if (!settings.trading['Trade Reject Time']) errors.push('❌ Trade Reject Time is required');
      if (!settings.trading['Trade Reject percentage needed']) errors.push('❌ Trade Reject percentage needed is required');
    }
    if (!settings.roster['Min Innings pitched per team per week']) errors.push('❌ Min Innings pitched per team per week is required');
    const foreignerTeamLimit = settings.roster['Foreigner On Team Limit'];
    const foreignerActiveLimit = settings.roster['Foreigner Active Limit'];
    if (!foreignerTeamLimit) errors.push('❌ Foreigner On Team Limit is required');
    if (!foreignerActiveLimit) errors.push('❌ Foreigner Active Limit is required');
    if (foreignerTeamLimit && foreignerActiveLimit) {
      const foreignerError = validateForeignerLimits(foreignerTeamLimit, foreignerActiveLimit);
      if (foreignerError) errors.push(`❌ ${foreignerError}`);
    }
    const nonMinorTotal = Object.entries(settings.roster['Roster Positions'])
      .filter(([pos]) => pos !== 'NA')
      .reduce((sum, [, cnt]) => sum + cnt, 0);
    const minorCount = settings.roster['Roster Positions']['NA'] || 0;
    if (nonMinorTotal > 25) errors.push('❌ Active (non-NA) positions cannot exceed 25');
    if (minorCount > 5) errors.push('❌ NA slots cannot exceed 5');
    if (nonMinorTotal === 0) errors.push('❌ At least one active (non-NA) roster position is required');
    if (!settings.scoring['Start Scoring On']) errors.push('❌ Start Scoring On is required');
    const dateErrors = validateDraftAndScoringDates();
    if (dateErrors.scoringDateError) errors.push(`❌ ${dateErrors.scoringDateError}`);
    if (dateErrors.draftTimeError) errors.push(`❌ ${dateErrors.draftTimeError}`);
    if (!Array.isArray(settings.scoring['Batter Stat Categories']) || settings.scoring['Batter Stat Categories'].length === 0) {
      errors.push('❌ At least one Batter Stat Category is required');
    }
    if (!Array.isArray(settings.scoring['Pitcher Stat Categories']) || settings.scoring['Pitcher Stat Categories'].length === 0) {
      errors.push('❌ At least one Pitcher Stat Category is required');
    }
    {
      // 打者＋投手合計最多 MAX_STAT_CATEGORIES 項（畫面到上限就停用其他項目，這裡再檢查一次；伺服器端也會擋）
      const b = settings.scoring['Batter Stat Categories'], p = settings.scoring['Pitcher Stat Categories'];
      if (Array.isArray(b) && Array.isArray(p) && b.length > 0 && p.length > 0) {
        const catError = statCategoriesError(b, p);
        if (catError) errors.push(`❌ ${catError}`);
      }
    }
    if (!settings.playoffs['Playoffs']) errors.push('❌ Playoffs setting is required');
    if (settings.playoffs['Playoffs']) {
      const playoffMatch = settings.playoffs['Playoffs'].match(/^(\d+) teams/);
      if (playoffMatch) {
        const playoffTeams = parseInt(playoffMatch[1]);
        const maxTeams = parseInt(settings.general['Max Teams']);
        if (playoffTeams > maxTeams) {
          errors.push(`❌ Playoff teams (${playoffTeams}) cannot exceed Max Teams (${maxTeams})`);
        }
      }
      if (!settings.playoffs['Playoffs start']) errors.push('❌ Playoffs start date is required');
      const orderError = playoffsOrderError(settings);
      if (orderError) errors.push(`❌ ${orderError}`);
      // 季後賽＋之後 1 週準備週放不進可使用的週次 → 不給過
      const fitError = checkPlayoffsFit({ weekStarts, playoffsType: settings.playoffs['Playoffs'], playoffsStart: settings.playoffs['Playoffs start'], startScoringOn: settings.scoring['Start Scoring On'] });
      if (fitError) errors.push(`❌ ${fitError}`);
      if (!settings.playoffs['Playoff/ranking Tie-Breaker']) errors.push('❌ Playoff/ranking Tie-Breaker is required');
      if (!settings.playoffs['Playoff Reseeding']) errors.push('❌ Playoff Reseeding is required');
      if (!settings.playoffs['Lock Eliminated Teams']) errors.push('❌ Lock Eliminated Teams is required');
    }
    if (!settings.league['Make League Publicly Viewable']) errors.push('❌ Make League Publicly Viewable setting is required');
    if (!settings.league['Invite Permissions']) errors.push('❌ Invite Permissions setting is required');
    if (renew && inviteIds.length + 1 > parseInt(settings.general['Max Teams'])) {
      errors.push(`❌ 邀請的人數（加上你共 ${inviteIds.length + 1} 隊）超過隊伍數上限 ${settings.general['Max Teams']}`);
    }

    // 積分制：每個計分項目的權重都要合法（-10～10、最多 1 位小數）
    if (hasWeightErrors()) errors.push('❌ Category weights must be between -10 and 10 (1 decimal place max)');

    return errors;
  };

  const handleSave = async () => {
    // Check if total admin disable is active
    if (createLeagueDisabled) {
      setSaveMessage('❌ 管理員目前已關閉建立聯盟功能');
      return;
    }

    // Check if user has no quota
    if (quotaDisabled) {
      notify({ type: 'error', title: '額度不足', message: '請先至 Portaly 購買額度。' });
      return;
    }

    const validationErrors = validateSettings();
    if (validationErrors.length > 0) {
      setSaveMessage(validationErrors.join('\n'));
      return;
    }

    setIsSaving(true);
    setSaveMessage('');

    try {
      const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
      const manager_id = cookie?.split('=')[1];

      if (!manager_id) {
        setSaveMessage('❌ 請先登入');
        setIsSaving(false);
        return;
      }

      const response = await fetch('/api/league-settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          settings,
          manager_id,
          categoryWeights: settings.general['Scoring Type'] === 'Head-to-Head Fantasy Points' ? categoryWeights : null,
          schedule: scheduleData,
          ...(renew ? { renew_from: renew.league_id, invite_manager_ids: inviteIds } : {}),
        }),
      });

      const result = await response.json();
      if (response.ok && result.success) {
        setLeagueId(result.league_id);
        setShowSuccessAnimation(true);
        window.dispatchEvent(new Event('leagues-changed'));
        setTimeout(() => {
          window.location.href = `/league/${result.league_id}`;
        }, 2000);
      } else {
        setSaveMessage(`❌ 保存失敗: ${result.error || '未知錯誤'}`);
      }
    } catch (error) {
      console.error('Save error:', error);
      setSaveMessage('❌ 保存失敗：網路連線異常，請檢查網路後再試一次');
    } finally {
      setIsSaving(false);
    }
  };

  const isClosed = Boolean(closedAfter) && new Date() >= new Date(closedAfter);
  if (isClosed) {
    return (
      <StateScreen
        title="目前不開放建立聯盟"
        text="這個賽季的建立聯盟時間已經結束，無法再建立新的聯盟。"
        actionLabel="回首頁"
        onAction={() => router.push('/home')}
      />
    );
  }

  // 只有「管理員暫停建立」才擋整頁；額度不足則留在頁面上提示
  if (createLeagueDisabled && !quotaDisabled) {
    return (
      <StateScreen
        tone="red"
        title="暫時無法建立聯盟"
        text="管理員目前暫停開放建立聯盟，請稍後再試。"
        actionLabel="回首頁"
        onAction={() => router.push('/home')}
      />
    );
  }

  const isHidden = (section, key) =>
    (section === 'trading' && key !== 'Trade Review' && settings.trading['Trade Review'] === 'No review') ||
    (section === 'trading' && key === 'Trade Reject percentage needed' && settings.trading['Trade Review'] !== 'League votes') ||
    (section === 'general' && settings.general['Draft Type'] !== 'Live Draft' && ['Live Draft Pick Time', 'Live Draft Time'].includes(key));

  const blocked = isSaving || createLeagueDisabled || quotaDisabled;
  const isSuccessMessage = typeof saveMessage === 'string' && saveMessage.includes('✅');

  return (
    <>
      {showSuccessAnimation && <SuccessOverlay title={renew ? '聯盟續開成功！' : '聯盟建立成功！'} text={renew && inviteIds.length > 0 ? `已通知 ${inviteIds.length} 位玩家，正在前往聯盟頁面…` : '正在前往你的聯盟頁面…'} />}

      <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
        <FormHero
          eyebrow={renew ? '續開聯盟' : '建立聯盟'}
          title={renew ? `續開「${renew.settings?.league_name || '聯盟'}」` : '建立新聯盟'}
          subtitle={renew
            ? '規則已經帶入舊聯盟的設定，可以直接調整。新賽季的日期請確認，選秀時間要重新選；最後選擇要邀請誰回來。'
            : '設定聯盟的規則：選秀、陣容、計分與季後賽。建立後，部分設定在選秀後就不能再修改，請先確認。'}
        />

        <div className="mt-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
          <SectionNav sectionKeys={SECTION_KEYS} />

          <div className="min-w-0 space-y-5">
            <LeagueSettingsSections
              settings={settings}
              sectionKeys={SECTION_KEYS}
              maxCategories={MAX_STAT_CATEGORIES}
              settingOptions={settingOptions}
              categoryWeights={categoryWeights}
              onChange={handleSettingChange}
              onToggleCategory={handleMultiSelectChange}
              onWeightChange={handleWeightChange}
              onRosterChange={handleRosterPositionChange}
              isHidden={isHidden}
              dateErrors={dateValidationErrors}
              minDraftDateTime={minDraftDateTime}
              draftTimeConflicts={draftTimeConflicts}
              onConflicts={setDraftTimeConflicts}
              validateWeight={validateWeight}
              isAverageBased={isAverageBasedCategory}
            />

            <SchedulePreview settings={settings} onValidationChange={handleScheduleValidation} onScheduleChange={handleScheduleChange} />

            {renew && <RenewInvitePicker members={inviteCandidates} selected={inviteIds} onChange={setInviteIds} maxTeams={parseInt(settings.general['Max Teams'])} />}

            <ActionBar
              messages={saveMessage ? (
                <Notice tone={isSuccessMessage ? 'success' : 'error'} className="mb-3">
                  {typeof saveMessage === 'string'
                    ? saveMessage.split('\n').map((line, i) => <div key={i}>{translateError(line)}</div>)
                    : saveMessage}
                </Notice>
              ) : null}
            >
              <button
                type="button"
                onClick={() => { setSettings(cloneSettings(initialSettings)); setSaveMessage(''); setScheduleData([]); }}
                className={GHOST_BTN}
              >
                重設
              </button>
              <button type="button" onClick={handleSave} disabled={blocked} className={PRIMARY_BTN}>
                {isSaving ? (renew ? '續開中…' : '建立中…') : (renew ? '續開聯盟' : '建立聯盟')}
              </button>
            </ActionBar>
          </div>
        </div>
      </div>
    </>
  );
}

