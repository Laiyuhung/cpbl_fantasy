'use client';
import PageLoader from '@/components/PageLoader';

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { formatStatDisplayValue } from '@/lib/statDisplayFormat';
import { FormHero, Chip, StateScreen } from '@/components/leagueForm/ui';

const BATTER_LOWER_BETTER = new Set(['cs', 'k', 'gidp']);
const PITCHER_LOWER_BETTER = new Set(['era', 'whip', 'bb/9', 'bb', 'er', 'ra', 'h/9', 'h', 'hbp', 'hr', 'ibb', 'l', 'obpa', 'rl']);

const BATTER_SUM_FIELDS = ['b_gp', 'b_pa', 'b_ab', 'b_r', 'b_h', 'b_1b', 'b_2b', 'b_3b', 'b_hr', 'b_xbh', 'b_tb', 'b_rbi', 'b_bb', 'b_ibb', 'b_hbp', 'b_k', 'b_sb', 'b_cs', 'b_sh', 'b_sf', 'b_gidp', 'b_e', 'b_cyc'];
const PITCHER_SUM_FIELDS = ['p_app', 'p_gs', 'p_rapp', 'p_tbf', 'p_pc', 'p_w', 'p_l', 'p_sv', 'p_hld', 'p_svhld', 'p_rw', 'p_rl', 'p_k', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_qs', 'p_cg', 'p_sho', 'p_pg', 'p_nh'];

function getCategoryAbbr(category) {
  const matches = String(category || '').match(/\(([^)]+)\)/g);
  if (matches && matches.length > 0) {
    return matches[matches.length - 1].replace(/[()]/g, '').trim().toUpperCase();
  }
  return (category || '').trim().toUpperCase();
}

function getCategoryType(category, settings) {
  if (settings?.batter_categories?.includes(category)) return 'batter';
  if (settings?.pitcher_categories?.includes(category)) return 'pitcher';
  return null;
}

function getCategoryRecordKey(type, category) {
  return `${type}:${category}`;
}

function parseBaseballIpToOuts(value) {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.floor(parsed) * 3 + Math.round((parsed % 1) * 10);
}

function formatOutsToIp(outs) {
  const safeOuts = Number.isFinite(Number(outs)) ? Number(outs) : 0;
  return `${Math.floor(safeOuts / 3)}.${safeOuts % 3}`;
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'string' && value.toUpperCase() === 'INF') return Number.POSITIVE_INFINITY;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeStatRow(row) {
  return {
    ...row,
    pitchingOuts: parseBaseballIpToOuts(row?.p_ip ?? row?.p_outs ?? row?.p_out),
  };
}

function makeEmptyAggregate() {
  return {
    ...BATTER_SUM_FIELDS.reduce((acc, field) => ({ ...acc, [field]: 0 }), {}),
    ...PITCHER_SUM_FIELDS.reduce((acc, field) => ({ ...acc, [field]: 0 }), {}),
    pitchingOuts: 0,
  };
}

function addRowToAggregate(target, row) {
  BATTER_SUM_FIELDS.forEach((field) => {
    target[field] += toNumber(row?.[field]);
  });

  PITCHER_SUM_FIELDS.forEach((field) => {
    target[field] += toNumber(row?.[field]);
  });

  target.pitchingOuts += parseBaseballIpToOuts(row?.p_ip ?? row?.p_outs ?? row?.p_out);
  return target;
}

function resolveCategoryValue(stats, category, type) {
  const abbr = getCategoryAbbr(category).toLowerCase();

  if (type === 'batter') {
    const batterValue = (key) => toNumber(stats?.[`b_${key}`]);

    switch (abbr) {
      case 'avg':
        return batterValue('ab') > 0 ? batterValue('h') / batterValue('ab') : 0;
      case 'obp': {
        const denominator = batterValue('ab') + batterValue('bb') + batterValue('hbp') + batterValue('sf');
        return denominator > 0 ? (batterValue('h') + batterValue('bb') + batterValue('hbp')) / denominator : 0;
      }
      case 'slg':
        return batterValue('ab') > 0 ? batterValue('tb') / batterValue('ab') : 0;
      case 'ops': {
        const denominator = batterValue('ab') + batterValue('bb') + batterValue('hbp') + batterValue('sf');
        const obp = denominator > 0 ? (batterValue('h') + batterValue('bb') + batterValue('hbp')) / denominator : 0;
        const slg = batterValue('ab') > 0 ? batterValue('tb') / batterValue('ab') : 0;
        return obp + slg;
      }
      default:
        return batterValue(abbr);
    }
  }

  const pitcherValue = (key) => toNumber(stats?.[`p_${key}`]);
  const innings = (toNumber(stats?.pitchingOuts) || 0) / 3;

  switch (abbr) {
    case 'ip':
    case 'out':
    case 'outs':
      return toNumber(stats?.pitchingOuts);
    case 'era':
      return innings > 0 ? (pitcherValue('er') * 9) / innings : 0;
    case 'whip':
      return innings > 0 ? (pitcherValue('h') + pitcherValue('bb')) / innings : 0;
    case 'k/9':
      return innings > 0 ? (pitcherValue('k') * 9) / innings : 0;
    case 'bb/9':
      return innings > 0 ? (pitcherValue('bb') * 9) / innings : 0;
    case 'k/bb':
      if (pitcherValue('bb') === 0) return pitcherValue('k') > 0 ? Number.POSITIVE_INFINITY : 0;
      return pitcherValue('k') / pitcherValue('bb');
    case 'h/9':
      return innings > 0 ? (pitcherValue('h') * 9) / innings : 0;
    case 'obpa':
      return pitcherValue('tbf') > 0 ? (pitcherValue('h') + pitcherValue('bb') + pitcherValue('hbp')) / pitcherValue('tbf') : 0;
    case 'win%':
      return (pitcherValue('w') + pitcherValue('l')) > 0 ? pitcherValue('w') / (pitcherValue('w') + pitcherValue('l')) : 0;
    case 'sv+hld':
      return pitcherValue('sv') + pitcherValue('hld');
    default:
      return pitcherValue(abbr);
  }
}

function isLowerBetter(category, type) {
  const abbr = getCategoryAbbr(category).toLowerCase();
  if (type === 'batter') return BATTER_LOWER_BETTER.has(abbr);
  return PITCHER_LOWER_BETTER.has(abbr);
}

function compareCategoryValues(aValue, bValue, category, type) {
  const lowerBetter = isLowerBetter(category, type);
  const a = aValue === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : (Number.isFinite(aValue) ? aValue : 0);
  const b = bValue === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : (Number.isFinite(bValue) ? bValue : 0);

  if (a === b) return 0;
  if (Math.abs(a - b) < 1e-9) return 0;
  if (lowerBetter) return a < b ? -1 : 1;
  return a > b ? -1 : 1;
}

function formatCategoryValue(category, value) {
  const abbr = getCategoryAbbr(category);

  if (value === null || value === undefined) return '-';
  if (value === Number.POSITIVE_INFINITY) return 'INF';

  if (abbr === 'IP') return formatStatDisplayValue(formatOutsToIp(value), 'IP');
  if (abbr === 'OUT' || abbr === 'OUTS') return String(Math.round(Number(value) || 0));

  return String(formatStatDisplayValue(value, category));
}

function getManagerLabel(member) {
  return member?.nickname || member?.managers?.name || member?.name || '未知';
}

const PANEL = 'overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70';
const TH = 'whitespace-nowrap bg-slate-100 px-2 py-2.5 text-center text-xs font-black tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400 sm:px-3';
const STICKY_TH = 'sticky left-0 z-20 min-w-[130px] bg-slate-100 px-3 py-2.5 text-left text-xs font-black tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400 sm:min-w-[170px]';
const STICKY_TD = 'sticky left-0 z-10 bg-white px-3 py-2.5 text-sm font-bold text-slate-900 dark:bg-slate-900 dark:text-white';

function Panel({ title, description, right, children }) {
  return (
    <section className={PANEL}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 dark:border-white/10 sm:px-6">
        <div className="flex items-start gap-2.5">
          <span className="mt-1 h-5 w-1.5 shrink-0 rounded-full bg-cyan-500" />
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white sm:text-lg">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">{description}</p>}
          </div>
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

function StatTable({ title, description, categories, managers, totalsByManager, type }) {
  return (
    <Panel title={title} description={description}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr>
              <th className={STICKY_TH}>玩家</th>
              {categories.map((category) => (
                <th key={category} className={`${TH} min-w-[64px] sm:min-w-[84px]`} title={category}>{getCategoryAbbr(category)}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {managers.map((manager) => {
              const totals = totalsByManager.get(String(manager.manager_id)) || makeEmptyAggregate();
              return (
                <tr key={manager.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                  <td className={STICKY_TD}>{getManagerLabel(manager)}</td>
                  {categories.map((category) => (
                    <td key={category} className="whitespace-nowrap px-2 py-2.5 text-center font-mono text-xs text-slate-700 dark:text-slate-200 sm:px-3 sm:text-sm">
                      {formatCategoryValue(category, resolveCategoryValue(totals, category, type))}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function RecordTable({ title, description, categories, managers, recordsByManager, type }) {
  return (
    <Panel title={title} description={description}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr>
              <th className={STICKY_TH}>玩家</th>
              {categories.map((category) => (
                <th key={category} className={`${TH} min-w-[64px] sm:min-w-[84px]`} title={category}>{getCategoryAbbr(category)}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {managers.map((manager) => {
              const record = recordsByManager.get(String(manager.manager_id)) || {};
              return (
                <tr key={manager.manager_id} className="hover:bg-slate-50 dark:hover:bg-white/5">
                  <td className={STICKY_TD}>{getManagerLabel(manager)}</td>
                  {categories.map((category) => {
                    const value = record[getCategoryRecordKey(type, category)] || { w: 0, l: 0, t: 0 };
                    const tone = value.w > value.l ? 'text-emerald-600 dark:text-emerald-300' : value.w < value.l ? 'text-rose-600 dark:text-rose-300' : 'text-slate-600 dark:text-slate-300';
                    return (
                      <td key={category} className="px-2 py-2 text-center sm:px-3">
                        <span className={`inline-block whitespace-nowrap rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] font-bold dark:bg-white/10 sm:text-xs ${tone}`}>
                          {value.w}-{value.l}-{value.t}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function AllCompletedWeeksBestWorst({ title, description, categories, weeklyBestWorstByCategory, type }) {
  if (Object.keys(weeklyBestWorstByCategory).length === 0) {
    return (
      <Panel title={title} description={description}>
        <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">還沒有已結束的週次</div>
      </Panel>
    );
  }

  const cell = (entry, category, tone) => (
    entry ? (
      <div className="flex flex-col gap-0.5">
        <span className="font-bold text-slate-900 dark:text-white">{entry.managerName}</span>
        <span className={`text-xs ${tone}`}>{formatCategoryValue(category, entry.value)}（第 {entry.week} 週）</span>
      </div>
    ) : <span className="text-slate-400">-</span>
  );

  return (
    <Panel title={title} description={description}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr>
              <th className={`${STICKY_TH} !min-w-[90px]`}>項目</th>
              <th className={`${TH} !text-left !text-emerald-600 dark:!text-emerald-300`}>最佳</th>
              <th className={`${TH} !text-left !text-rose-600 dark:!text-rose-300`}>最差</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {categories.map((category) => {
              const data = weeklyBestWorstByCategory[getCategoryRecordKey(type, category)];
              if (!data) return null;
              return (
                <tr key={category} className="hover:bg-slate-50 dark:hover:bg-white/5">
                  <td className={STICKY_TD}>{getCategoryAbbr(category)}</td>
                  <td className="min-w-[180px] px-3 py-3">{cell(data.best[0], category, 'text-emerald-600 dark:text-emerald-300')}</td>
                  <td className="min-w-[180px] px-3 py-3">{cell(data.worst[0], category, 'text-rose-600 dark:text-rose-300')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export default function RecordBookPage() {
  const params = useParams();
  const leagueId = params.leagueId;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [leagueName, setLeagueName] = useState('紀錄');
  const [schedule, setSchedule] = useState([]);
  const [availableWeeks, setAvailableWeeks] = useState([]);
  const [matchups, setMatchups] = useState([]);
  const [weeklyStats, setWeeklyStats] = useState([]);
  const [members, setMembers] = useState([]);
  const [settings, setSettings] = useState({ batter_categories: [], pitcher_categories: [] });
  const [selectedWeek, setSelectedWeek] = useState('');

  useEffect(() => {
    if (!leagueId) return;

    const fetchRecordBook = async () => {
      setLoading(true);
      setError('');

      try {
        const response = await fetch(`/api/league/${leagueId}/record-book`);
        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.error || '載入紀錄失敗');
        }

        setSchedule(result.schedule || []);
        setAvailableWeeks(result.availableWeeks || []);
        setMatchups(result.matchups || []);
        setWeeklyStats(result.weeklyStats || []);
        setMembers(result.members || []);
        setSettings(result.settings || { batter_categories: [], pitcher_categories: [] });

        if ((result.availableWeeks || []).length > 0) {
          const nextSelectedWeek = String(result.availableWeeks[result.availableWeeks.length - 1]);
          setSelectedWeek(nextSelectedWeek);
        }

        if (result.settings?.league_name) {
          setLeagueName(result.settings.league_name);
        }
      } catch (fetchError) {
        console.error('Record book load error:', fetchError);
        setError(fetchError.message || '載入紀錄失敗');
      } finally {
        setLoading(false);
      }
    };

    fetchRecordBook();
  }, [leagueId]);

  useEffect(() => {
    if (!selectedWeek && availableWeeks.length > 0) {
      setSelectedWeek(String(availableWeeks[availableWeeks.length - 1]));
    }
  }, [selectedWeek, availableWeeks]);

  const managerList = useMemo(() => {
    return (members || [])
      .map((member) => ({ ...member, displayName: getManagerLabel(member) }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'en', { numeric: true }));
  }, [members]);

  const statsByWeekAndManager = useMemo(() => {
    const map = new Map();
    (weeklyStats || []).forEach((row) => {
      const weekKey = String(row.week_number);
      const managerKey = String(row.manager_id);
      if (!map.has(weekKey)) map.set(weekKey, new Map());
      map.get(weekKey).set(managerKey, normalizeStatRow(row));
    });
    return map;
  }, [weeklyStats]);

  const totalsByManager = useMemo(() => {
    const map = new Map();
    managerList.forEach((manager) => map.set(String(manager.manager_id), makeEmptyAggregate()));

    (weeklyStats || []).forEach((row) => {
      const managerKey = String(row.manager_id);
      const current = map.get(managerKey) || makeEmptyAggregate();
      addRowToAggregate(current, row);
      map.set(managerKey, current);
    });

    return map;
  }, [managerList, weeklyStats]);

  const recordsByManager = useMemo(() => {
    const createRecordBucket = () => {
      const bucket = {};
      (settings.batter_categories || []).forEach((category) => {
        bucket[getCategoryRecordKey('batter', category)] = { w: 0, l: 0, t: 0 };
      });
      (settings.pitcher_categories || []).forEach((category) => {
        bucket[getCategoryRecordKey('pitcher', category)] = { w: 0, l: 0, t: 0 };
      });
      return bucket;
    };

    const map = new Map();
    managerList.forEach((manager) => map.set(String(manager.manager_id), createRecordBucket()));
    const completedWeekKeys = new Set(
      (schedule || [])
        .filter((week) => isWeekCompleted(week.week_end))
        .map((week) => String(week.week_number))
    );

    (matchups || []).forEach((matchup) => {
      const weekKey = String(matchup.week_number);
      if (!completedWeekKeys.has(weekKey)) return;

      const managerA = String(matchup.manager_id_a || '');
      const managerB = String(matchup.manager_id_b || '');
      if (!managerA || !managerB) return;

      const weekRows = statsByWeekAndManager.get(weekKey) || new Map();
      const rowA = weekRows.get(managerA) || normalizeStatRow({ manager_id: managerA, week_number: matchup.week_number });
      const rowB = weekRows.get(managerB) || normalizeStatRow({ manager_id: managerB, week_number: matchup.week_number });

        // Process batter categories explicitly with 'batter' type (b_h, b_k, b_bb, etc.)
        (settings.batter_categories || []).forEach((category) => {
          const valueA = resolveCategoryValue(rowA, category, 'batter');
          const valueB = resolveCategoryValue(rowB, category, 'batter');
          const comparison = compareCategoryValues(valueA, valueB, category, 'batter');
          const bucketA = map.get(managerA);
          const bucketB = map.get(managerB);
          const recordKey = getCategoryRecordKey('batter', category);
          if (!bucketA || !bucketB) return;
          if (comparison < 0) {
            bucketA[recordKey].w += 1;
            bucketB[recordKey].l += 1;
          } else if (comparison > 0) {
            bucketA[recordKey].l += 1;
            bucketB[recordKey].w += 1;
          } else {
            bucketA[recordKey].t += 1;
            bucketB[recordKey].t += 1;
          }
        });

        // Process pitcher categories explicitly with 'pitcher' type (p_h, p_k, p_bb, etc.)
        (settings.pitcher_categories || []).forEach((category) => {
          const valueA = resolveCategoryValue(rowA, category, 'pitcher');
          const valueB = resolveCategoryValue(rowB, category, 'pitcher');
          const comparison = compareCategoryValues(valueA, valueB, category, 'pitcher');
          const bucketA = map.get(managerA);
          const bucketB = map.get(managerB);
          const recordKey = getCategoryRecordKey('pitcher', category);
          if (!bucketA || !bucketB) return;

          if (comparison < 0) {
            bucketA[recordKey].w += 1;
            bucketB[recordKey].l += 1;
          } else if (comparison > 0) {
            bucketA[recordKey].l += 1;
            bucketB[recordKey].w += 1;
          } else {
            bucketA[recordKey].t += 1;
            bucketB[recordKey].t += 1;
          }
        });
    });

    return map;
  }, [matchups, managerList, schedule, settings, statsByWeekAndManager]);

  const selectedWeekRowsByManager = useMemo(() => {
    const weekRows = statsByWeekAndManager.get(String(selectedWeek)) || new Map();
    const map = new Map();

    managerList.forEach((manager) => {
      const row = weekRows.get(String(manager.manager_id)) || normalizeStatRow({ manager_id: manager.manager_id, week_number: selectedWeek });
      map.set(String(manager.manager_id), row);
    });

    return map;
  }, [managerList, selectedWeek, statsByWeekAndManager]);

  const sectionData = useMemo(() => {
    const buildCategories = (type) => (type === 'batter' ? settings.batter_categories : settings.pitcher_categories);

    return {
      batter: buildCategories('batter'),
      pitcher: buildCategories('pitcher'),
    };
  }, [settings]);

  const selectedWeekMeta = useMemo(() => {
    return schedule.find((week) => String(week.week_number) === String(selectedWeek));
  }, [schedule, selectedWeek]);

  // 判断周次是否已完成 (week_end < 当前日期)
  function isWeekCompleted(weekEndStr) {
    if (!weekEndStr) return false;
    const weekEndDate = new Date(weekEndStr);
    return new Date() > weekEndDate;
  }

  // 获取已完成的周次
  const completedWeeks = useMemo(() => {
    return (schedule || []).filter((week) => isWeekCompleted(week.week_end));
  }, [schedule]);

  // 计算 Weekly Best / Worst
  const weeklyBestWorstByCategory = useMemo(() => {
    if (completedWeeks.length === 0) return {};

    const result = {};
    const allCategories = [...(settings.batter_categories || []), ...(settings.pitcher_categories || [])];

    allCategories.forEach((category) => {
      const type = getCategoryType(category, settings);
      if (!type) return;
      const recordKey = getCategoryRecordKey(type, category);

      const entries = []; // { manager, value, managerName }

      completedWeeks.forEach((week) => {
        const weekKey = String(week.week_number);
        const weekRows = statsByWeekAndManager.get(weekKey) || new Map();

        managerList.forEach((manager) => {
          const row = weekRows.get(String(manager.manager_id));
          if (row) {
            const value = resolveCategoryValue(row, category, type);
            if (Number.isFinite(value)) {
              entries.push({
                manager,
                managerName: manager.displayName,
                value,
                week: week.week_number,
              });
            }
          }
        });
      });

      if (entries.length === 0) return;

      // 排序：lower is better 则升序，否则降序
      const isLower = isLowerBetter(category, type);
      entries.sort((a, b) => isLower ? a.value - b.value : b.value - a.value);

      // 取最佳3个和最差3个
      const best = entries.slice(0, 3);
      const worst = entries.slice(-3).reverse();

      result[recordKey] = { best, worst };
    });

    return result;
  }, [completedWeeks, managerList, statsByWeekAndManager, settings]);

  const totalMatchups = matchups.length;
  const weekCount = availableWeeks.length;
  const managerCount = managerList.length;

  if (loading) {
    return (
      <PageLoader text="載入紀錄中…" />
    );
  }

  if (error) {
    return <StateScreen tone="red" title="無法載入紀錄" text={error} actionLabel="回首頁" />;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-8">
      <FormHero eyebrow="紀錄" title="聯盟紀錄" subtitle="球季累計數據、各類別的勝負紀錄，以及已結束週次中的最佳與最差表現。">
        <Chip>{managerCount} 位玩家</Chip>
        <Chip tone="cyan">已結束 {completedWeeks.length} / {weekCount} 週</Chip>
        <Chip>{totalMatchups} 場對戰</Chip>
      </FormHero>

      <StatTable
        title="球季累計・打擊"
        description="把每週數據加總，比率類項目用累計數據重新計算。"
        categories={sectionData.batter}
        managers={managerList}
        totalsByManager={totalsByManager}
        type="batter"
      />

      <StatTable
        title="球季累計・投球"
        description="投球局數以出局數換算，累計的 ERA、WHIP 等比率才會正確。"
        categories={sectionData.pitcher}
        managers={managerList}
        totalsByManager={totalsByManager}
        type="pitcher"
      />

      <RecordTable
        title="各項目勝負紀錄・打擊"
        description="每週對戰中，每個打擊項目各記一筆 勝-敗-和。"
        categories={sectionData.batter}
        managers={managerList}
        recordsByManager={recordsByManager}
        type="batter"
      />

      <RecordTable
        title="各項目勝負紀錄・投球"
        description="每週對戰中，每個投球項目各記一筆 勝-敗-和。"
        categories={sectionData.pitcher}
        managers={managerList}
        recordsByManager={recordsByManager}
        type="pitcher"
      />

      {completedWeeks.length > 0 && (
        <>
          <AllCompletedWeeksBestWorst
            title="歷史最佳／最差・打擊"
            description="所有已結束的週次中，每個打擊項目的最佳與最差表現。"
            categories={sectionData.batter}
            weeklyBestWorstByCategory={weeklyBestWorstByCategory}
            type="batter"
          />

          <AllCompletedWeeksBestWorst
            title="歷史最佳／最差・投球"
            description="所有已結束的週次中，每個投球項目的最佳與最差表現。"
            categories={sectionData.pitcher}
            weeklyBestWorstByCategory={weeklyBestWorstByCategory}
            type="pitcher"
          />
        </>
      )}
    </div>
  );
}
