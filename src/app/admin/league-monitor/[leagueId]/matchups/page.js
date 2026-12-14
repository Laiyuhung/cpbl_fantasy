'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';

export default function AdminMatchupsPage() {
    const params = useParams();
    const leagueId = params.leagueId;

    const [loading, setLoading] = useState(true);
    const [matchups, setMatchups] = useState([]);
    const [scroingSettings, setScoringSettings] = useState(null);
    const [selectedWeek, setSelectedWeek] = useState('1'); // Default to Week 1 or current
    const [availableWeeks, setAvailableWeeks] = useState([]);
    const [selectedMatchupIndex, setSelectedMatchupIndex] = useState(0);
    const [scheduleData, setScheduleData] = useState([]);
    const [weekDropdownOpen, setWeekDropdownOpen] = useState(false);
    const [activeTab, setActiveTab] = useState('categories'); // 'categories' or 'stats'
    const [playerStats, setPlayerStats] = useState({ batting: [], pitching: [] });
    const [playerStatsLoading, setPlayerStatsLoading] = useState(false);

    // Fetch league data and determine current week
    useEffect(() => {
        if (!leagueId) return;

        const fetchLeagueData = async () => {
            try {
                const response = await fetch(`/api/league/${leagueId}`);
                const result = await response.json();

                if (result.success && result.schedule) {
                    setScheduleData(result.schedule);

                    // Generate available weeks from schedule
                    const weeks = result.schedule.map(w => w.week_number);
                    setAvailableWeeks(weeks);

                    // Determine current week based on today's date
                    const today = new Date();
                    let currentWeek = 1;

                    // If before first week, use week 1
                    if (today < new Date(result.schedule[0].week_start)) {
                        currentWeek = 1;
                    }
                    // If after last week, use last week
                    else if (today > new Date(result.schedule[result.schedule.length - 1].week_end)) {
                        currentWeek = result.schedule[result.schedule.length - 1].week_number;
                    }
                    // Find current week
                    else {
                        const current = result.schedule.find(w => today >= new Date(w.week_start) && today <= new Date(w.week_end));
                        if (current) currentWeek = current.week_number;
                    }

                    setSelectedWeek(currentWeek.toString());
                }
            } catch (error) {
                console.error("Error loading league data:", error);
            }
        };

        fetchLeagueData();
    }, [leagueId]);

    useEffect(() => {
        if (!leagueId || !selectedWeek) return;

        const fetchData = async () => {
            setLoading(true);
            try {
                const res = await fetch(`/api/league/${leagueId}/matchups/stats?week=${selectedWeek}`);
                const data = await res.json();

                if (data.success) {
                    setMatchups(data.matchups);
                    setScoringSettings(data.settings);
                    setSelectedMatchupIndex(0); // Reset selection
                } else {
                    console.error("Failed to fetch matchups:", data.error);
                }
            } catch (error) {
                console.error("Error loading matchups:", error);
            } finally {
                setLoading(false);
            }
        };

        fetchData();
    }, [leagueId, selectedWeek]);

    // Fetch player stats when tab switches to 'stats' or matchup changes
    useEffect(() => {
        if (activeTab !== 'stats' || !leagueId || !selectedWeek || !matchups[selectedMatchupIndex]) return;

        const fetchPlayerStats = async () => {
            setPlayerStatsLoading(true);
            try {
                const res = await fetch(`/api/league/${leagueId}/matchups/player-stats?week=${selectedWeek}`);
                const data = await res.json();
                if (data.success) {
                    setPlayerStats({ batting: data.batting || [], pitching: data.pitching || [] });
                }
            } catch (error) {
                console.error('Error fetching player stats:', error);
            } finally {
                setPlayerStatsLoading(false);
            }
        };
        fetchPlayerStats();
    }, [activeTab, leagueId, selectedWeek, selectedMatchupIndex, matchups]);

    // Display Helper - 直接顯示後端的值
    const formatStat = (val, cat, stats = null) => {
        // 1/0：K/BB 的 BB=0、0 局有失分的 ERA／WHIP／BB9／H9 都顯示 INF
        if (stats && isInfiniteRate(cat, stats)) return 'INF';
        // K/BB: BB=0 且 K>0 時顯示 INF
        if (cat === 'p_k/bb') {
            const k = Number(stats?.p_k);
            const bb = Number(stats?.p_bb);
            if (Number.isFinite(k) && Number.isFinite(bb) && bb === 0 && k > 0) {
                return 'INF';
            }
            if (val === null || val === undefined) {
                return 'INF';
            }
        }

        // 如果值為 undefined 或 null，顯示 0
        if (val === undefined || val === null) {
            return '0';
        }

        // 計算型數據走全站統一格式（src/lib/shared/statDisplayFormat.js）：.333、3.45、9.1
        return formatStatDisplayValue(val, cat);
    };

    const getAbbr = (cat) => {
        const match = cat.match(/\(([^)]+)\)[^(]*$/);
        return match ? match[1] : cat;
    };


    const getDbCol = (cat, type) => {
        // 提取縮寫並轉小寫
        const abbr = getAbbr(cat).toLowerCase();

        const mappedAbbr = {
            'sv+hld': 'svhld',
            'out': 'outs',
        }[abbr] || abbr;

        // 直接加上前綴
        const prefix = type === 'batter' ? 'b_' : 'p_';
        return `${prefix}${mappedAbbr}`;
    };

    // Team abbreviation helper
    const getTeamAbbr = (team) => {
        switch (team) {
            case '統一獅': return 'UL';
            case '富邦悍將': return 'FG';
            case '樂天桃猿': return 'RM';
            case '中信兄弟': return 'B';
            case '味全龍': return 'W';
            case '台鋼雄鷹': return 'TSG';
            default: return team?.substring(0, 2) || '-';
        }
    };

    const getTeamColor = (team) => {
        switch (team) {
            case '統一獅': return 'text-orange-600 dark:text-orange-400';
            case '富邦悍將': return 'text-sky-600 dark:text-sky-400';
            case '樂天桃猿': return 'text-rose-600 dark:text-rose-400';
            case '中信兄弟': return 'text-yellow-600 dark:text-yellow-400';
            case '味全龍': return 'text-red-600 dark:text-red-400';
            case '台鋼雄鷹': return 'text-green-600 dark:text-green-400';
            default: return 'text-slate-500 dark:text-slate-400';
        }
    };

    // Get stat value from player data
    const getStatValue = (stat, abbr) => {
        const key = abbr.toLowerCase();
        if (key === 'fp') {
            if (stat.fp === null || stat.fp === undefined) return '-';
            return formatStatDisplayValue(stat.fp, 'FP');
        }
        const val = key === 'out' ? (stat.outs ?? stat.out) : stat[key];
        // 計算型數據走全站統一格式（src/lib/shared/statDisplayFormat.js）
        if (['avg', 'obp', 'slg', 'ops', 'era', 'whip', 'k/9', 'bb/9', 'h/9', 'obpa', 'win%'].includes(key)) {
            return formatStatDisplayValue(val ?? 0, abbr);
        }
        if (key === 'ip') {
            return formatStatDisplayValue(stat.ip_display ?? val ?? 0, 'IP');
        }
        if (key === 'k/bb') {
            const k = Number(stat.k);
            const bb = Number(stat.bb);
            if (Number.isFinite(k) && Number.isFinite(bb) && bb === 0 && k > 0) {
                return 'INF';
            }
            return val === null || val === undefined ? 'INF' : formatStatDisplayValue(val, 'K/BB');
        }
        return val ?? 0;
    };

    // Build player stats columns: add FP for fantasy points leagues,
    // and avoid duplicate AB/IP when those are already scoring categories.
    const isFantasyPoints = scroingSettings?.scoring_type === 'Head-to-Head Fantasy Points';
    const hasABCategory = (scroingSettings?.batter_categories || []).some(
        (cat) => getAbbr(cat).toLowerCase() === 'ab'
    );
    const batterColumns = [
        ...(isFantasyPoints ? ['FP'] : []),
        ...(hasABCategory ? [] : ['AB']),
        ...(scroingSettings?.batter_categories?.map(cat => getAbbr(cat)) || []),
    ];

    const hasIPCategory = (scroingSettings?.pitcher_categories || []).some(
        (cat) => getAbbr(cat).toLowerCase() === 'ip'
    );
    const pitcherColumns = [
        ...(isFantasyPoints ? ['FP'] : []),
        ...(hasIPCategory ? [] : ['IP']),
        ...(scroingSettings?.pitcher_categories?.map(cat => getAbbr(cat)) || []),
    ];

    // Helper to determine if higher is better for a stat
    const isHigherBetter = (dbCol) => {
        const col = dbCol.toLowerCase();
        
        // Pitcher stats where LOWER is better
        const pitcherLowerIsBetter = {
            'p_l': true,        // Losses
            'p_rl': true,       // Relief Losses
            'p_h': true,        // Hits
            'p_hr': true,       // Home Runs
            'p_bb': true,       // Walks
            'p_ibb': true,      // Intentional Walks
            'p_hbp': true,      // Hit Batters
            'p_ra': true,       // Runs Allowed
            'p_er': true,       // Earned Runs
            'p_era': true,      // ERA
            'p_whip': true,     // WHIP
            'p_bb/9': true,     // Walks Per 9 Innings
            'p_h/9': true,      // Hits Per 9 Innings
            'p_obpa': true      // On-base Percentage Against
        };
        
        // Batter stats where LOWER is better
        const batterLowerIsBetter = {
            'b_k': true,        // Strikeouts
            'b_so': true,       // Strikeouts (alternate)
            'b_cs': true,       // Caught Stealing
            'b_gidp': true      // Ground Into Double Play
        };
        
        return !(pitcherLowerIsBetter[col] || batterLowerIsBetter[col]);
    };

    // Helper to determine category winner (handles INF values)
    const getWinningValue = (val1, val2, dbCol) => {
        const col = dbCol.toLowerCase();
        
        // Handle INF values - INF is always the best (only for K/BB)
        const isINF1 = val1 === 'INF';
        const isINF2 = val2 === 'INF';
        
        // INF 對「越高越好」（K/BB）是最好，對「越低越好」（ERA、WHIP…）是最差
        if (isINF1 && isINF2) return null; // Tie
        if (isINF1 || isINF2) {
            const infWins = isHigherBetter(col);
            if (isINF1) return infWins ? 1 : 2;
            return infWins ? 2 : 1;
        }
        
        const num1 = Number(val1) || 0;
        const num2 = Number(val2) || 0;
        
        if (num1 === num2) return null; // Tie
        
        if (isHigherBetter(col)) {
            return num1 > num2 ? 1 : (num2 > num1 ? 2 : null);
        } else {
            return num1 < num2 ? 1 : (num2 < num1 ? 2 : null);
        }
    };

    const activeMatchup = matchups[selectedMatchupIndex];

    return (
        <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-3xl shadow-sm p-4 sm:p-8">
            <div className="space-y-4 sm:space-y-8">
                <div className="flex items-center justify-between gap-2">
                    <h1 className="text-2xl sm:text-4xl font-black text-slate-900 dark:text-white">對戰</h1>
                    <div className="relative flex items-center bg-slate-50 dark:bg-slate-800/80 rounded-full p-1.5 border border-slate-200 dark:border-white/10 shadow-lg">
                        <button
                            onClick={() => {
                                const currentIndex = availableWeeks.indexOf(parseInt(selectedWeek));
                                if (currentIndex > 0) {
                                    setSelectedWeek(availableWeeks[currentIndex - 1].toString());
                                }
                            }}
                            disabled={availableWeeks.indexOf(parseInt(selectedWeek)) <= 0 || loading}
                            className="w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-900 dark:text-white disabled:opacity-30 disabled:hover:bg-transparent transition-all"
                        >
                            <svg className="w-5 h-5 sm:w-6 sm:h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                        </button>

                        <button
                            onClick={() => setWeekDropdownOpen(!weekDropdownOpen)}
                            className="flex flex-col items-center min-w-[100px] sm:min-w-[160px] px-2 sm:px-4 hover:bg-slate-100 dark:hover:bg-white/10 rounded-2xl py-1 transition-all group"
                        >
                            <div className="flex items-center gap-1 sm:gap-2">
                                <span className="text-sm sm:text-lg font-black text-slate-900 dark:text-white tracking-wide group-hover:text-cyan-700 dark:group-hover:text-cyan-300 transition-colors">
                                    第 {selectedWeek} 週
                                </span>
                                <svg className={`w-4 h-4 text-slate-500 dark:text-white/50 transition-transform duration-300 ${weekDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                            {scheduleData.find(w => w.week_number === parseInt(selectedWeek)) && (
                                <span className="text-[10px] sm:text-xs font-bold text-cyan-700 dark:text-cyan-300/80 uppercase tracking-widest">
                                    {new Date(scheduleData.find(w => w.week_number === parseInt(selectedWeek)).week_start).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} - {new Date(scheduleData.find(w => w.week_number === parseInt(selectedWeek)).week_end).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })}
                                </span>
                            )}
                        </button>

                        <button
                            onClick={() => {
                                const currentIndex = availableWeeks.indexOf(parseInt(selectedWeek));
                                if (currentIndex < availableWeeks.length - 1) {
                                    setSelectedWeek(availableWeeks[currentIndex + 1].toString());
                                }
                            }}
                            disabled={availableWeeks.indexOf(parseInt(selectedWeek)) >= availableWeeks.length - 1 || loading}
                            className="w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-900 dark:text-white disabled:opacity-30 disabled:hover:bg-transparent transition-all"
                        >
                            <svg className="w-5 h-5 sm:w-6 sm:h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                        </button>

                        {/* Custom Dropdown Content */}
                        {weekDropdownOpen && (
                            <>
                                <div className="fixed inset-0 z-[100]" onClick={() => setWeekDropdownOpen(false)}></div>
                                <div className="fixed sm:absolute top-1/2 sm:top-full left-1/2 -translate-x-1/2 -translate-y-1/2 sm:translate-y-0 sm:mt-4 w-[calc(100vw-2rem)] sm:w-[280px] max-w-[320px] bg-white dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-white/10 rounded-2xl shadow-2xl z-[101] overflow-hidden animate-in fade-in zoom-in duration-200">
                                    <div className="max-h-[60vh] sm:max-h-[400px] overflow-y-auto py-2 px-2 custom-scrollbar">
                                        {scheduleData.map((week) => (
                                            <button
                                                key={week.week_number}
                                                onClick={() => {
                                                    setSelectedWeek(week.week_number.toString());
                                                    setWeekDropdownOpen(false);
                                                }}
                                                className={`w-full flex flex-col items-start px-4 py-3 rounded-xl transition-all mb-1 ${parseInt(selectedWeek) === week.week_number
                                                    ? 'bg-cyan-600/30 border border-cyan-500/50'
                                                    : 'hover:bg-slate-100 dark:hover:bg-white/10 border border-transparent'
                                                    }`}
                                            >
                                                <div className="flex items-center justify-between w-full">
                                                    <span className={`text-sm font-black ${parseInt(selectedWeek) === week.week_number ? 'text-slate-900 dark:text-white' : 'text-slate-500 dark:text-white/70'}`}>
                                                        第 {week.week_number} 週
                                                    </span>
                                                    {parseInt(selectedWeek) === week.week_number && (
                                                        <span className="w-2 h-2 rounded-full bg-cyan-500 shadow-[0_0_8px_rgba(168,85,247,0.5)]"></span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2 mt-0.5">
                                                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest">
                                                        {new Date(week.week_start).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} - {new Date(week.week_end).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })}
                                                    </span>
                                                    <span className={`text-[9px] px-1.5 py-0.5 rounded-md font-black uppercase ${week.week_type === 'playoffs' ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-400' :
                                                        week.week_type === 'makeup' ? 'bg-yellow-500/20 text-yellow-600 dark:text-yellow-400' :
                                                            'bg-cyan-500/10 text-sky-600 dark:text-sky-400'
                                                        }`}>
                                                        {week.week_type === 'regular_season' ? 'Reg' : week.week_type === 'playoffs' ? 'Post' : 'Mkp'}
                                                    </span>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </div>

                {/* Matchup Carousel */}
                {loading ? (
                    <div className="w-full h-64 bg-slate-100 dark:bg-white/5 rounded-3xl animate-pulse border border-slate-200 dark:border-white/5 flex flex-col items-center justify-center gap-4">
                        <div className="w-16 h-16 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
                        <span className="text-cyan-700 dark:text-cyan-300 font-bold tracking-widest uppercase text-sm">載入對戰中…</span>
                    </div>
                ) : matchups.length > 0 && (
                    <div className="flex overflow-x-auto pb-4 gap-4 scrollbar-thin scrollbar-thumb-cyan-500/50">
                        {matchups.map((match, idx) => {
                            const isSelected = idx === selectedMatchupIndex;
                            return (
                                <div
                                    key={idx}
                                    onClick={() => setSelectedMatchupIndex(idx)}
                                    className={`
                                    min-w-[220px] sm:min-w-[280px] cursor-pointer rounded-lg border p-2.5 sm:p-3 flex flex-col justify-center transition-all
                                    ${isSelected
                                            ? 'bg-cyan-600/30 border-cyan-400 shadow-md ring-1 ring-cyan-400'
                                            : 'bg-slate-50 dark:bg-slate-800/60 border-cyan-500/30 hover:border-cyan-400/50 hover:bg-slate-100 dark:hover:bg-white/10'
                                        }
                                `}
                                >
                                    <div className="flex justify-between items-center text-sm">
                                        <div className="flex flex-col gap-0.5 truncate max-w-[100px]">
                                            <span className="truncate text-slate-800 dark:text-cyan-100 font-semibold">{match.manager1.nickname}</span>
                                            <span className="truncate text-cyan-700 dark:text-cyan-300 text-xs font-bold">{match.manager1.record}</span>
                                        </div>
                                        <div className="flex flex-col items-center px-2">
                                            <span className="text-cyan-600 dark:text-cyan-400 text-xs">vs</span>
                                            <div className="flex items-center gap-1 text-slate-800 dark:text-cyan-100 font-bold text-sm">
                                                <span>{match.score_a || 0}</span>
                                                <span className="text-cyan-600 dark:text-cyan-400">-</span>
                                                <span>{match.score_b || 0}</span>
                                            </div>
                                        </div>
                                        <div className="flex flex-col gap-0.5 truncate max-w-[100px] text-right">
                                            <span className="truncate text-slate-800 dark:text-cyan-100 font-semibold">{match.manager2.nickname}</span>
                                            <span className="truncate text-cyan-700 dark:text-cyan-300 text-xs font-bold">{match.manager2.record}</span>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {!loading && matchups.length === 0 ? (
                    <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-12">
                        <p className="text-center text-cyan-700 dark:text-cyan-300">這一週沒有對戰。</p>
                    </div>
                ) : !loading && activeMatchup && (
                    <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
                        {/* Header */}
                        <div className="bg-slate-50 dark:bg-white/5 p-3 sm:p-6 border-b border-slate-200 dark:border-white/10">
                            <div className="flex justify-between items-center px-2 md:px-8">
                                {/* Manager 1 */}
                                <div className="flex items-center gap-3 md:gap-4 flex-1">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
                                            <div className="font-bold text-sm sm:text-lg md:text-xl truncate text-slate-900 dark:text-white">{activeMatchup.manager1.nickname}</div>
                                            <div className="text-[10px] sm:text-sm font-bold text-cyan-700 dark:text-cyan-300 bg-cyan-500/10 px-1.5 sm:px-2 py-0.5 rounded border border-cyan-500/20">{activeMatchup.manager1.record}</div>
                                        </div>
                                        <div className="text-xs md:text-sm text-cyan-700 dark:text-cyan-200 truncate">{activeMatchup.manager1.team_name}</div>
                                    </div>
                                </div>

                                <div className="px-2 sm:px-4 text-center shrink-0">
                                    <div className="flex items-center gap-1.5 sm:gap-3">
                                        <div className="text-2xl sm:text-3xl md:text-4xl font-black text-slate-900 dark:text-white">{activeMatchup.score_a || 0}</div>
                                        <div className="text-base sm:text-xl md:text-2xl font-bold text-slate-500 dark:text-white/70">VS</div>
                                        <div className="text-2xl sm:text-3xl md:text-4xl font-black text-slate-900 dark:text-white">{activeMatchup.score_b || 0}</div>
                                    </div>
                                </div>

                                {/* Manager 2 */}
                                <div className="flex items-center gap-3 md:gap-4 flex-1 justify-end text-right">
                                    <div className="min-w-0 flex flex-col items-end">
                                        <div className="flex items-center gap-1 sm:gap-2 flex-wrap justify-end">
                                            <div className="text-[10px] sm:text-sm font-bold text-cyan-700 dark:text-cyan-300 bg-cyan-500/10 px-1.5 sm:px-2 py-0.5 rounded border border-cyan-500/20">{activeMatchup.manager2.record}</div>
                                            <div className="font-bold text-sm sm:text-lg md:text-xl truncate text-slate-900 dark:text-white">{activeMatchup.manager2.nickname}</div>
                                        </div>
                                        <div className="text-xs md:text-sm text-cyan-700 dark:text-cyan-200 truncate">{activeMatchup.manager2.team_name}</div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Tab Switcher */}
                        <div className="flex justify-center border-b border-cyan-500/20 bg-slate-50/70 dark:bg-slate-900/50">
                            <button
                                onClick={() => setActiveTab('categories')}
                                className={`px-4 sm:px-6 py-2.5 sm:py-3 text-xs sm:text-sm font-bold uppercase tracking-wider transition-all ${activeTab === 'categories'
                                    ? 'text-cyan-700 dark:text-cyan-300 border-b-2 border-cyan-500 bg-cyan-500/10'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-cyan-700 dark:hover:text-cyan-300 hover:bg-cyan-500/5'
                                    }`}
                            >
                                類別
                            </button>
                            <button
                                onClick={() => setActiveTab('stats')}
                                className={`px-4 sm:px-6 py-2.5 sm:py-3 text-xs sm:text-sm font-bold uppercase tracking-wider transition-all ${activeTab === 'stats'
                                    ? 'text-cyan-700 dark:text-cyan-300 border-b-2 border-cyan-500 bg-cyan-500/10'
                                    : 'text-slate-500 dark:text-slate-400 hover:text-cyan-700 dark:hover:text-cyan-300 hover:bg-cyan-500/5'
                                    }`}
                            >
                                球員數據
                            </button>
                        </div>

                        {/* Categories Tab Content */}
                        {activeTab === 'categories' && (
                            <div className="overflow-x-auto">
                                {/* Stats Table */}
                                <div className="w-full">
                                    <Table>
                                        <TableHeader className="hidden">
                                            <TableRow>
                                                <TableHead className="w-[40%] text-right text-cyan-700 dark:text-cyan-300">玩家 1</TableHead>
                                                <TableHead className="w-[20%] text-center text-cyan-700 dark:text-cyan-300">項目</TableHead>
                                                <TableHead className="w-[40%] text-left text-cyan-700 dark:text-cyan-300">玩家 2</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody className="divide-y divide-cyan-500/10">
                                            {/* Batting Stats */}
                                            <TableRow className="bg-slate-50/70 dark:bg-slate-900/40 hover:bg-slate-100 dark:hover:bg-white/10">
                                                <TableCell colSpan={3} className="font-bold text-center text-xs uppercase tracking-widest text-cyan-600 dark:text-cyan-400 py-2">打擊</TableCell>
                                            </TableRow>
                                            {/* AB - 只在不是計分項目時顯示 */}
                                            {!scroingSettings?.batter_categories?.some(cat => getAbbr(cat).toLowerCase() === 'ab') && (
                                                <TableRow className="hover:bg-slate-100 dark:hover:bg-white/10 border-0">
                                                    <TableCell className="w-[40%] text-right font-mono text-base sm:text-lg md:text-xl font-medium text-slate-400 dark:text-slate-500 py-2 sm:py-3 pr-4 sm:pr-8 md:pr-12">{activeMatchup.manager1_stats.b_ab || 0}</TableCell>
                                                    <TableCell className="w-[20%] text-center font-bold text-xs sm:text-sm text-slate-400 dark:text-slate-500 uppercase tracking-wider py-2 sm:py-3">AB</TableCell>
                                                    <TableCell className="w-[40%] text-left font-mono text-base sm:text-lg md:text-xl font-medium text-slate-400 dark:text-slate-500 py-2 sm:py-3 pl-4 sm:pl-8 md:pl-12">{activeMatchup.manager2_stats.b_ab || 0}</TableCell>
                                                </TableRow>
                                            )}
                                            {scroingSettings?.batter_categories?.map(cat => {
                                                const dbCol = getDbCol(cat, 'batter');
                                                const val1 = activeMatchup.manager1_stats[dbCol];
                                                const val2 = activeMatchup.manager2_stats[dbCol];
                                                const abbr = getAbbr(cat);
                                                const weight = scroingSettings?.category_weights?.batter?.[cat];
                                                const isFantasyPoints = scroingSettings?.scoring_type === 'Head-to-Head Fantasy Points';
                                                return (
                                                    <TableRow key={cat} className="hover:bg-slate-100 dark:hover:bg-white/10 border-0">
                                                        <TableCell className="w-[40%] text-right font-mono text-base sm:text-lg md:text-xl font-medium text-slate-800 dark:text-cyan-100 py-2 sm:py-3 pr-4 sm:pr-8 md:pr-12">{formatStat(val1, dbCol, activeMatchup.manager1_stats)}</TableCell>
                                                        <TableCell className="w-[20%] text-center py-2 sm:py-3">
                                                            <span className="font-bold text-xs sm:text-sm text-cyan-700 dark:text-cyan-300 uppercase tracking-wider">{abbr}</span>
                                                            {isFantasyPoints && weight !== undefined && (
                                                                <span className="ml-1 text-xs text-yellow-700 dark:text-yellow-300 font-bold">x{weight}</span>
                                                            )}
                                                        </TableCell>
                                                        <TableCell className="w-[40%] text-left font-mono text-base sm:text-lg md:text-xl font-medium text-slate-800 dark:text-cyan-100 py-2 sm:py-3 pl-4 sm:pl-8 md:pl-12">{formatStat(val2, dbCol, activeMatchup.manager2_stats)}</TableCell>
                                                    </TableRow>
                                                );
                                            })}


                                            {/* Pitching Stats */}
                                            <TableRow className="bg-slate-50/70 dark:bg-slate-900/40 hover:bg-slate-100 dark:hover:bg-white/10">
                                                <TableCell colSpan={3} className="font-bold text-center text-xs uppercase tracking-widest text-cyan-600 dark:text-cyan-400 py-2 mt-4">投球</TableCell>
                                            </TableRow>
                                            {/* IP - 只在不是計分項目時顯示 */}
                                            {!scroingSettings?.pitcher_categories?.some(cat => getAbbr(cat).toLowerCase() === 'ip') && (
                                                <TableRow className="hover:bg-slate-100 dark:hover:bg-white/10 border-0">
                                                    <TableCell className="w-[40%] text-right font-mono text-base sm:text-lg md:text-xl font-medium text-slate-400 dark:text-slate-500 py-2 sm:py-3 pr-4 sm:pr-8 md:pr-12">{activeMatchup.manager1_stats.p_ip || '0.0'}</TableCell>
                                                    <TableCell className="w-[20%] text-center font-bold text-xs sm:text-sm text-slate-400 dark:text-slate-500 uppercase tracking-wider py-2 sm:py-3">IP</TableCell>
                                                    <TableCell className="w-[40%] text-left font-mono text-base sm:text-lg md:text-xl font-medium text-slate-400 dark:text-slate-500 py-2 sm:py-3 pl-4 sm:pl-8 md:pl-12">{activeMatchup.manager2_stats.p_ip || '0.0'}</TableCell>
                                                </TableRow>
                                            )}
                                            {scroingSettings?.pitcher_categories?.map(cat => {
                                                const dbCol = getDbCol(cat, 'pitcher');
                                                const val1 = activeMatchup.manager1_stats[dbCol];
                                                const val2 = activeMatchup.manager2_stats[dbCol];
                                                const abbr = getAbbr(cat);
                                                const weight = scroingSettings?.category_weights?.pitcher?.[cat];
                                                const isFantasyPoints = scroingSettings?.scoring_type === 'Head-to-Head Fantasy Points';
                                                return (
                                                    <TableRow key={cat} className="hover:bg-slate-100 dark:hover:bg-white/10 border-0">
                                                        <TableCell className="w-[40%] text-right font-mono text-base sm:text-lg md:text-xl font-medium text-slate-800 dark:text-cyan-100 py-2 sm:py-3 pr-4 sm:pr-8 md:pr-12">{formatStat(val1, dbCol, activeMatchup.manager1_stats)}</TableCell>
                                                        <TableCell className="w-[20%] text-center py-2 sm:py-3">
                                                            <span className="font-bold text-xs sm:text-sm text-cyan-700 dark:text-cyan-300 uppercase tracking-wider">{abbr}</span>
                                                            {isFantasyPoints && weight !== undefined && (
                                                                <span className="ml-1 text-xs text-yellow-700 dark:text-yellow-300 font-bold">x{weight}</span>
                                                            )}
                                                        </TableCell>
                                                        <TableCell className="w-[40%] text-left font-mono text-base sm:text-lg md:text-xl font-medium text-slate-800 dark:text-cyan-100 py-2 sm:py-3 pl-4 sm:pl-8 md:pl-12">{formatStat(val2, dbCol, activeMatchup.manager2_stats)}</TableCell>
                                                    </TableRow>
                                                );
                                            })}
                                        </TableBody>
                                    </Table>
                                </div>
                            </div>
                        )}

                        {/* Stats Tab Content - Player Level Stats */}
                        {activeTab === 'stats' && (
                            <div className="p-4">
                                {playerStatsLoading ? (
                                    <div className="flex flex-col items-center justify-center py-12">
                                        <div className="w-12 h-12 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin mb-4"></div>
                                        <span className="text-cyan-700 dark:text-cyan-300 font-bold">載入球員數據中…</span>
                                    </div>
                                ) : (
                                    <div className="space-y-8">
                                        {/* Manager 1 Batting */}
                                        <div>
                                            <h3 className="text-base sm:text-lg font-bold text-cyan-700 dark:text-cyan-300 mb-2 sm:mb-3 flex items-center gap-2">
                                                <span className="w-2 h-5 bg-cyan-500 rounded-full"></span>
                                                {activeMatchup.manager1.nickname} - Batting
                                            </h3>
                                            <div className="overflow-x-auto">
                                                <table className="w-full text-sm">
                                                    <thead>
                                                        <tr className="bg-slate-50 dark:bg-slate-800/60 text-cyan-700 dark:text-cyan-300 text-xs uppercase">
                                                            <th className="px-3 py-2 text-left">球員</th>
                                                            {batterColumns.map(col => (
                                                                <th key={col} className={`px-2 py-2 text-center ${col === 'FP' ? 'text-amber-700 dark:text-amber-300' : ''}`}>{col}</th>
                                                            ))}
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                                        {playerStats.batting
                                                            .filter(s => s.manager_id === activeMatchup.manager1_id && s.gp > 0)
                                                            .sort((a, b) => (b.ab || 0) - (a.ab || 0))
                                                            .map((stat, idx) => (
                                                                <tr key={idx} className="hover:bg-slate-100 dark:hover:bg-white/10">
                                                                    <td className="px-3 py-2 whitespace-nowrap">
                                                                        <span className="text-slate-900 dark:text-white font-medium">{stat.player_name}</span>
                                                                        <span className={`ml-1 text-xs font-bold ${getTeamColor(stat.player_team)}`}>{getTeamAbbr(stat.player_team)}</span>
                                                                    </td>
                                                                    {batterColumns.map(col => (
                                                                        <td key={col} className={`px-2 py-2 text-center font-mono ${col === 'FP' ? 'text-amber-700 dark:text-amber-300 font-black' : 'text-slate-600 dark:text-slate-300'}`}>{getStatValue(stat, col)}</td>
                                                                    ))}
                                                                </tr>
                                                            ))}
                                                        {playerStats.batting.filter(s => s.manager_id === activeMatchup.manager1_id && s.gp > 0).length === 0 && (
                                                            <tr><td colSpan={batterColumns.length + 1} className="text-center py-4 text-slate-500 italic">沒有打擊紀錄</td></tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>

                                        {/* Manager 2 Batting */}
                                        <div>
                                            <h3 className="text-base sm:text-lg font-bold text-cyan-700 dark:text-cyan-300 mb-2 sm:mb-3 flex items-center gap-2">
                                                <span className="w-2 h-5 bg-cyan-500 rounded-full"></span>
                                                {activeMatchup.manager2.nickname} - Batting
                                            </h3>
                                            <div className="overflow-x-auto">
                                                <table className="w-full text-sm">
                                                    <thead>
                                                        <tr className="bg-slate-50 dark:bg-slate-800/60 text-cyan-700 dark:text-cyan-300 text-xs uppercase">
                                                            <th className="px-3 py-2 text-left">球員</th>
                                                            {batterColumns.map(col => (
                                                                <th key={col} className={`px-2 py-2 text-center ${col === 'FP' ? 'text-amber-700 dark:text-amber-300' : ''}`}>{col}</th>
                                                            ))}
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                                        {playerStats.batting
                                                            .filter(s => s.manager_id === activeMatchup.manager2_id && s.gp > 0)
                                                            .sort((a, b) => (b.ab || 0) - (a.ab || 0))
                                                            .map((stat, idx) => (
                                                                <tr key={idx} className="hover:bg-slate-100 dark:hover:bg-white/10">
                                                                    <td className="px-3 py-2 whitespace-nowrap">
                                                                        <span className="text-slate-900 dark:text-white font-medium">{stat.player_name}</span>
                                                                        <span className={`ml-1 text-xs font-bold ${getTeamColor(stat.player_team)}`}>{getTeamAbbr(stat.player_team)}</span>
                                                                    </td>
                                                                    {batterColumns.map(col => (
                                                                        <td key={col} className={`px-2 py-2 text-center font-mono ${col === 'FP' ? 'text-amber-700 dark:text-amber-300 font-black' : 'text-slate-600 dark:text-slate-300'}`}>{getStatValue(stat, col)}</td>
                                                                    ))}
                                                                </tr>
                                                            ))}
                                                        {playerStats.batting.filter(s => s.manager_id === activeMatchup.manager2_id && s.gp > 0).length === 0 && (
                                                            <tr><td colSpan={batterColumns.length + 1} className="text-center py-4 text-slate-500 italic">沒有打擊紀錄</td></tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>

                                        {/* Manager 1 Pitching */}
                                        <div>
                                            <h3 className="text-base sm:text-lg font-bold text-cyan-700 dark:text-cyan-300 mb-2 sm:mb-3 flex items-center gap-2">
                                                <span className="w-2 h-5 bg-cyan-500 rounded-full"></span>
                                                {activeMatchup.manager1.nickname} - Pitching
                                            </h3>
                                            <div className="overflow-x-auto">
                                                <table className="w-full text-sm">
                                                    <thead>
                                                        <tr className="bg-slate-50 dark:bg-slate-800/60 text-cyan-700 dark:text-cyan-300 text-xs uppercase">
                                                            <th className="px-3 py-2 text-left">球員</th>
                                                            {pitcherColumns.map(col => (
                                                                <th key={col} className={`px-2 py-2 text-center ${col === 'FP' ? 'text-amber-700 dark:text-amber-300' : ''}`}>{col}</th>
                                                            ))}
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                                        {playerStats.pitching
                                                            .filter(s => s.manager_id === activeMatchup.manager1_id && s.app > 0)
                                                            .sort((a, b) => (b.outs || 0) - (a.outs || 0))
                                                            .map((stat, idx) => (
                                                                <tr key={idx} className="hover:bg-slate-100 dark:hover:bg-white/10">
                                                                    <td className="px-3 py-2 whitespace-nowrap">
                                                                        <span className="text-slate-900 dark:text-white font-medium">{stat.player_name}</span>
                                                                        <span className={`ml-1 text-xs font-bold ${getTeamColor(stat.player_team)}`}>{getTeamAbbr(stat.player_team)}</span>
                                                                    </td>
                                                                    {pitcherColumns.map(col => (
                                                                        <td key={col} className={`px-2 py-2 text-center font-mono ${col === 'FP' ? 'text-amber-700 dark:text-amber-300 font-black' : 'text-slate-600 dark:text-slate-300'}`}>{getStatValue(stat, col)}</td>
                                                                    ))}
                                                                </tr>
                                                            ))}
                                                        {playerStats.pitching.filter(s => s.manager_id === activeMatchup.manager1_id && s.app > 0).length === 0 && (
                                                            <tr><td colSpan={pitcherColumns.length + 1} className="text-center py-4 text-slate-500 italic">沒有投球紀錄</td></tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>

                                        {/* Manager 2 Pitching */}
                                        <div>
                                            <h3 className="text-base sm:text-lg font-bold text-cyan-700 dark:text-cyan-300 mb-2 sm:mb-3 flex items-center gap-2">
                                                <span className="w-2 h-5 bg-cyan-500 rounded-full"></span>
                                                {activeMatchup.manager2.nickname} - Pitching
                                            </h3>
                                            <div className="overflow-x-auto">
                                                <table className="w-full text-sm">
                                                    <thead>
                                                        <tr className="bg-slate-50 dark:bg-slate-800/60 text-cyan-700 dark:text-cyan-300 text-xs uppercase">
                                                            <th className="px-3 py-2 text-left">球員</th>
                                                            {pitcherColumns.map(col => (
                                                                <th key={col} className={`px-2 py-2 text-center ${col === 'FP' ? 'text-amber-700 dark:text-amber-300' : ''}`}>{col}</th>
                                                            ))}
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                                        {playerStats.pitching
                                                            .filter(s => s.manager_id === activeMatchup.manager2_id && s.app > 0)
                                                            .sort((a, b) => (b.outs || 0) - (a.outs || 0))
                                                            .map((stat, idx) => (
                                                                <tr key={idx} className="hover:bg-slate-100 dark:hover:bg-white/10">
                                                                    <td className="px-3 py-2 whitespace-nowrap">
                                                                        <span className="text-slate-900 dark:text-white font-medium">{stat.player_name}</span>
                                                                        <span className={`ml-1 text-xs font-bold ${getTeamColor(stat.player_team)}`}>{getTeamAbbr(stat.player_team)}</span>
                                                                    </td>
                                                                    {pitcherColumns.map(col => (
                                                                        <td key={col} className={`px-2 py-2 text-center font-mono ${col === 'FP' ? 'text-amber-700 dark:text-amber-300 font-black' : 'text-slate-600 dark:text-slate-300'}`}>{getStatValue(stat, col)}</td>
                                                                    ))}
                                                                </tr>
                                                            ))}
                                                        {playerStats.pitching.filter(s => s.manager_id === activeMatchup.manager2_id && s.app > 0).length === 0 && (
                                                            <tr><td colSpan={pitcherColumns.length + 1} className="text-center py-4 text-slate-500 italic">沒有投球紀錄</td></tr>
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
