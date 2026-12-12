'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import PlayerAvatar from '@/components/PlayerAvatar';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import { formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';
import { formatWeekRange } from '@/components/overview/shared';
import PlayoffBracket from '@/components/overview/PlayoffBracket';
import useBoxPolling from '@/hooks/useBoxPolling';
import BoxModeBar from '@/components/BoxModeBar';
import { applyBoxToMatchups, applyBoxToPlayerStats, buildTodayDelta } from '@/lib/shared/matchupBoxDelta';

const twToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

const WEEK_TYPE_LABELS = {
    regular_season: { label: '例行賽', cls: 'bg-sky-500/15 text-sky-600 dark:text-sky-300' },
    playoffs: { label: '季後賽', cls: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300' },
    makeup: { label: '補賽週', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300' },
    preparation: { label: '準備週', cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
};

const WIN_CLASS = 'rounded-md bg-cyan-500/15 px-2 font-black text-cyan-700 dark:text-cyan-300';
const LOSE_CLASS = 'text-slate-800 dark:text-slate-100';

// 戰績小標籤（W-L-T）
function RecordChip({ record }) {
    return (
        <span
            title="戰績 W-L-T"
            className="shrink-0 whitespace-nowrap rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-700 dark:border-cyan-500/20 dark:text-cyan-300 sm:text-xs"
        >
            {record || '0-0-0'}
        </span>
    );
}

export default function MatchupsPage() {
    const params = useParams();
    const leagueId = params.leagueId;

    const [loading, setLoading] = useState(true);
    const [matchups, setMatchups] = useState([]);
    const [scroingSettings, setScoringSettings] = useState(null);
    const [selectedWeek, setSelectedWeek] = useState('');
    const [availableWeeks, setAvailableWeeks] = useState([]);
    const [currentManagerId, setCurrentManagerId] = useState(null);
    const [selectedMatchupIndex, setSelectedMatchupIndex] = useState(0);
    const [scheduleData, setScheduleData] = useState([]);
    const [weekDropdownOpen, setWeekDropdownOpen] = useState(false);
    const [activeTab, setActiveTab] = useState('categories'); // 'categories' or 'stats'
    const [playerStats, setPlayerStats] = useState({ batting: [], pitching: [] });
    const [playerStatsLoading, setPlayerStatsLoading] = useState(false);
    const [bootstrapReady, setBootstrapReady] = useState(false);
    const [loadedWeek, setLoadedWeek] = useState('');
    // 從聯盟首頁點對戰方塊進來：?week=週次&m=其中一位玩家 ID → 直接開那一週、選到那一場
    const targetRef = useRef({ week: null, manager: null });
    const [playoffPlan, setPlayoffPlan] = useState(null); // 季後賽＋排名賽對戰圖（資料庫函式 playoff_plan）
    const [useBox, setUseBox] = useState(false); // 即時數據模式：本週數據 + 今天的官網數據（前端合併、重算比分）
    const [todayBox, setTodayBox] = useState(null); // /matchups/today-box：今天的先發名單、官網資料、已登錄成績
    const [todayBoxLoading, setTodayBoxLoading] = useState(false);
    const [archived, setArchived] = useState(false); // 已封存的賽季：沒有每日陣容，所以沒有「該週由哪些球員組成」

    // 季後賽對戰圖：切到季後賽週才顯示（就算還沒開打也有完整賽程）；沒有季後賽或函式失敗就不顯示
    const selectedIsPlayoffWeek = scheduleData.find((w) => String(w.week_number) === String(selectedWeek))?.week_type === 'playoffs';
    useEffect(() => {
        if (!leagueId || !selectedIsPlayoffWeek) return;
        let cancelled = false;
        fetch(`/api/league/${leagueId}/playoff-plan`)
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => { if (!cancelled) setPlayoffPlan(json?.success ? json.plan : null); })
            .catch(() => { if (!cancelled) setPlayoffPlan(null); });
        return () => { cancelled = true; };
    }, [leagueId, selectedIsPlayoffWeek, selectedWeek]);

    // 即時數據模式：只有「今天落在這一週」才有意義（已結束／未開始的週次不處理）
    const weekMeta = scheduleData.find((w) => String(w.week_number) === String(selectedWeek));
    const todayStr = twToday();
    const weekIncludesToday = !!weekMeta && String(weekMeta.week_start).slice(0, 10) <= todayStr && todayStr <= String(weekMeta.week_end).slice(0, 10);
    const boxActive = useBox && weekIncludesToday && !archived;
    const { tick: boxTick, status: boxRtStatus, lastAt: boxLastAt, intervalSec: boxIntervalSec, phase: boxPhase } = useBoxPolling(boxActive); // 依後台爬取頻率主動重抓今天的官網數據
    useEffect(() => {
        if (!useBox || !weekIncludesToday || archived || !leagueId) return;
        let cancelled = false;
        setTodayBoxLoading(true);
        fetch(`/api/league/${leagueId}/matchups/today-box`, { cache: 'no-store' })
            .then((res) => res.json())
            .then((json) => { if (!cancelled) setTodayBox(json?.success ? json : null); })
            .catch(() => { if (!cancelled) setTodayBox(null); })
            .finally(() => { if (!cancelled) setTodayBoxLoading(false); });
        return () => { cancelled = true; };
    }, [useBox, weekIncludesToday, archived, leagueId, selectedWeek, boxTick]);

    // Get current user's manager ID
    useEffect(() => {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        if (cookie) {
            setCurrentManagerId(cookie.split('=')[1]);
        }
    }, []);

    // Fetch bootstrap data and determine current week
    useEffect(() => {
        if (!leagueId) return;

        const fetchLeagueData = async () => {
            setLoading(true);
            try {
                // 一次請求就拿到賽程＋本週對戰（原本先要 metaOnly 取得週次，再取資料，是兩次先後等待）
                const qs = new URLSearchParams(window.location.search);
                const wantWeek = parseInt(qs.get('week'), 10);
                targetRef.current = { week: Number.isFinite(wantWeek) ? wantWeek : null, manager: qs.get('m') };
                const response = await fetch(`/api/league/${leagueId}/matchups/stats`);
                const result = await response.json();

                if (result.success) {
                    setArchived(!!result.archived);
                    setScheduleData(result.schedule || []);

                    const weeks = Array.isArray(result.availableWeeks)
                        ? result.availableWeeks
                        : (result.schedule || []).map(w => w.week_number);
                    setAvailableWeeks(weeks);

                    if (result.selectedWeek) {
                        const initialWeek = String(result.selectedWeek);
                        setMatchups(result.matchups || []);
                        setScoringSettings(result.settings);
                        // 指定了別的週：先放預設那週的資料，selectedWeek 改成指定週，下面「換週」的效果會去載入它
                        const wantWeek = targetRef.current.week;
                        const useTarget = wantWeek && wantWeek !== Number(initialWeek) && weeks.includes(wantWeek);
                        if (wantWeek && !useTarget && wantWeek !== Number(initialWeek)) targetRef.current.week = null; // 指定的週不存在：當作沒指定
                        setSelectedWeek(useTarget ? String(wantWeek) : initialWeek);
                        setLoadedWeek(initialWeek);
                    }
                }
            } catch (error) {
                console.error("Error loading matchup bootstrap:", error);
            } finally {
                setLoading(false);
                setBootstrapReady(true);
            }
        };

        fetchLeagueData();
    }, [leagueId]);

    useEffect(() => {
        if (!bootstrapReady || !leagueId || !selectedWeek) return;
        if (selectedWeek === loadedWeek) return;

        const fetchData = async () => {
            setLoading(true);
            try {
                const res = await fetch(`/api/league/${leagueId}/matchups/stats?week=${selectedWeek}`);
                const data = await res.json();

                if (data.success) {
                    setArchived(!!data.archived);
                    setMatchups(data.matchups);
                    setScoringSettings(data.settings);
                    setLoadedWeek(String(selectedWeek));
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
    }, [bootstrapReady, leagueId, selectedWeek, loadedWeek]);

    // Fetch player stats when tab switches to 'stats' or matchup changes
    useEffect(() => {
        if (activeTab !== 'stats' || !leagueId || !selectedWeek || !matchups[selectedMatchupIndex]) return;
        if (archived) { setPlayerStats({ batting: [], pitching: [] }); return; } // 已封存：不需要去查球員明細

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
    }, [activeTab, leagueId, selectedWeek, selectedMatchupIndex, matchups, archived]);

    // 獨立處理 auto-select 用戶的對戰
    useEffect(() => {
        const { week: wantWeek, manager: wantM } = targetRef.current;
        if (wantM) {
            // 還沒載入到指定那一週就先等（換週載入完成後 loadedWeek 會變成指定週）
            if (!loadedWeek || (wantWeek && String(loadedWeek) !== String(wantWeek))) return;
            const idx = matchups.findIndex(m => m.manager1_id === wantM || m.manager2_id === wantM);
            targetRef.current = { week: null, manager: null };
            if (idx !== -1) { setSelectedMatchupIndex(idx); return; }
        }
        if (currentManagerId && matchups.length > 0) {
            const userIndex = matchups.findIndex(
                m => m.manager1_id === currentManagerId || m.manager2_id === currentManagerId
            );
            if (userIndex !== -1) {
                setSelectedMatchupIndex(userIndex);
            }
        }
    }, [currentManagerId, matchups, loadedWeek]);

    // Display Helper：K/BB 的 INF 判斷保留，其餘一律用全站統一格式（lib/statDisplayFormat）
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

        // 沒有值就當 0（比率類會顯示成 .000 / 0.00）
        return formatStatDisplayValue(val ?? 0, cat);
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
            case '統一獅': return 'text-orange-400';
            case '富邦悍將': return 'text-blue-400';
            case '樂天桃猿': return 'text-rose-400';
            case '中信兄弟': return 'text-yellow-400';
            case '味全龍': return 'text-red-400';
            case '台鋼雄鷹': return 'text-green-400';
            default: return 'text-slate-400';
        }
    };

    // Get stat value from player data（統一格式）
    const getStatValue = (stat, abbr) => {
        const key = abbr.toLowerCase();
        if (key !== 'fp' && key !== 'ip' && isInfiniteRate(abbr, stat)) return 'INF';
        if (key === 'fp') return formatStatDisplayValue(stat.fp, 'FP');
        if (key === 'ip') return formatStatDisplayValue(stat.ip_display ?? stat.ip ?? 0, 'IP');
        const val = key === 'out' ? (stat.outs ?? stat.out) : stat[key];
        if (key === 'k/bb') {
            const k = Number(stat.k);
            const bb = Number(stat.bb);
            if (Number.isFinite(k) && Number.isFinite(bb) && bb === 0 && k > 0) {
                return 'INF';
            }
            return val === null || val === undefined ? 'INF' : formatStatDisplayValue(val, abbr);
        }
        return formatStatDisplayValue(val ?? 0, abbr);
    };

    // Build batter columns: AB + league categories
    const isFantasyPoints = scroingSettings?.scoring_type === 'Head-to-Head Fantasy Points';
    const hasABCategory = (scroingSettings?.batter_categories || []).some(
        (cat) => getAbbr(cat).toLowerCase() === 'ab'
    );
    const batterColumns = [
        ...(isFantasyPoints ? ['FP'] : []),
        ...(hasABCategory ? [] : ['AB']),
        ...(scroingSettings?.batter_categories?.map(cat => getAbbr(cat)) || []),
    ];

    // Build pitcher columns: IP + league categories  
    const hasIPCategory = (scroingSettings?.pitcher_categories || []).some(
        (cat) => getAbbr(cat).toLowerCase() === 'ip'
    );
    const pitcherColumns = [
        ...(isFantasyPoints ? ['FP'] : []),
        ...(hasIPCategory ? [] : ['IP']),
        ...(scroingSettings?.pitcher_categories?.map(cat => getAbbr(cat)) || []),
    ];

    // 即時數據模式：把今天的官網數據併進已載入的本週數據（前端運算），其餘情況原樣顯示
    const boxDelta = boxActive && todayBox ? buildTodayDelta(todayBox) : null;
    const viewMatchups = boxDelta ? applyBoxToMatchups(matchups, boxDelta, scroingSettings) : matchups;
    const viewPlayerStats = boxDelta ? applyBoxToPlayerStats(playerStats, boxDelta, scroingSettings) : playerStats;
    const activeMatchup = viewMatchups[selectedMatchupIndex];

    const parseBaseballInnings = (value) => {
        if (value === null || value === undefined || value === '') return 0;
        const raw = String(value).trim();
        const [inningPartRaw, outPartRaw = '0'] = raw.split('.');
        const innings = Number(inningPartRaw);
        const outs = Number(outPartRaw);
        if (!Number.isFinite(innings)) return 0;
        if (!Number.isFinite(outs)) return innings;
        const safeOuts = Math.max(0, Math.min(2, outs));
        return innings + safeOuts / 3;
    };

    const minPitchingInnings = Number(scroingSettings?.min_innings_pitched_per_week || 0);
    const selectedWeekSchedule = scheduleData.find((w) => w.week_number === parseInt(selectedWeek));
    const isPastWeek = (() => {
        if (!selectedWeekSchedule?.week_end) return false;
        const now = new Date();
        const weekEnd = new Date(selectedWeekSchedule.week_end);
        weekEnd.setHours(23, 59, 59, 999);
        return now > weekEnd;
    })();

    // 已封存的賽季：各類別的勝負、投球局數是否達標，都是固定資料（API 回傳 category_results），不再用數據即時比較
    const storedCategories = activeMatchup?.category_results?.length ? activeMatchup.category_results : null;
    const storedByCol = storedCategories ? Object.fromEntries(storedCategories.map((r) => [String(r.col_name).toLowerCase(), r])) : null;
    const storedWinner = (dbCol) => {
        const r = storedByCol?.[String(dbCol || '').toLowerCase()];
        return r ? (r.result === 'a' ? 1 : r.result === 'b' ? 2 : null) : undefined; // undefined = 沒有固定資料，退回即時比較
    };
    const storedPitching = storedCategories?.filter((r) => r.category_type === 'pitcher');

    const manager1IPValue = parseBaseballInnings(activeMatchup?.manager1_stats?.p_ip);
    const manager2IPValue = parseBaseballInnings(activeMatchup?.manager2_stats?.p_ip);
    const manager1PitchingJudged = storedPitching?.length ? storedPitching.some((r) => r.under_ip_a) : isPastWeek && minPitchingInnings > 0 && manager1IPValue < minPitchingInnings;
    const manager2PitchingJudged = storedPitching?.length ? storedPitching.some((r) => r.under_ip_b) : isPastWeek && minPitchingInnings > 0 && manager2IPValue < minPitchingInnings;

    const getPitchingValueCellClass = ({ side, dbCol, winner }) => {
        const isIPCategory = dbCol?.toLowerCase() === 'p_ip';
        const sideJudged = side === 1 ? manager1PitchingJudged : manager2PitchingJudged;
        const opponentJudged = side === 1 ? manager2PitchingJudged : manager1PitchingJudged;

        if (sideJudged) {
            if (isIPCategory) return 'rounded-md bg-red-600 px-2 font-black text-white';
            return 'text-slate-400 dark:text-slate-500';
        }

        if (!sideJudged && !opponentJudged && winner === side) {
            return WIN_CLASS;
        }

        if (opponentJudged && !sideJudged) {
            return WIN_CLASS;
        }

        return LOSE_CLASS;
    };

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
    const isInfValue = (val, dbCol, stats = null) => {
        if (val === 'INF') return true;
        if (stats && isInfiniteRate(dbCol, stats)) return true;

        // K/BB can be represented as INF even when backend value is null.
        if (dbCol?.toLowerCase() === 'p_k/bb') {
            const k = Number(stats?.p_k);
            const bb = Number(stats?.p_bb);
            if (Number.isFinite(k) && Number.isFinite(bb) && bb === 0 && k > 0) {
                return true;
            }
            if (val === null || val === undefined) {
                return true;
            }
        }

        return false;
    };

    const getWinningValue = (val1, val2, dbCol, stats1 = null, stats2 = null) => {
        const col = dbCol.toLowerCase();
        
        // Handle INF values - INF is always the best (only for K/BB)
        const isINF1 = isInfValue(val1, dbCol, stats1);
        const isINF2 = isInfValue(val2, dbCol, stats2);
        
        // INF 對「越高越好」（K/BB）是最好，對「越低越好」（ERA、WHIP…）是最差
        if (isINF1 && isINF2) return null; // Tie
        if (isINF1 || isINF2) {
            const infWins = isHigherBetter(col);
            if (isINF1) return infWins ? 1 : 2;
            return infWins ? 2 : 1;
        }
        
        const parsed1 = Number(val1);
        const parsed2 = Number(val2);
        const num1 = Number.isFinite(parsed1) ? parsed1 : 0;
        const num2 = Number.isFinite(parsed2) ? parsed2 : 0;
        
        if (num1 === num2) return null; // Tie
        
        if (isHigherBetter(col)) {
            return num1 > num2 ? 1 : (num2 > num1 ? 2 : null);
        } else {
            return num1 < num2 ? 1 : (num2 < num1 ? 2 : null);
        }
    };

    const selectedWeekMeta = scheduleData.find((w) => w.week_number === parseInt(selectedWeek));
    const weekTypeBadge = (type) => {
        const meta = WEEK_TYPE_LABELS[type] || WEEK_TYPE_LABELS.regular_season;
        return <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-black ${meta.cls}`}>{meta.label}</span>;
    };
    const currentWeekIndex = availableWeeks.indexOf(parseInt(selectedWeek));
    const goWeek = (offset) => {
        const next = availableWeeks[currentWeekIndex + offset];
        if (next !== undefined) setSelectedWeek(next.toString());
    };
    const weekNavBtn = 'flex h-9 w-9 items-center justify-center rounded-full text-slate-700 transition-colors hover:bg-slate-200 disabled:opacity-30 disabled:hover:bg-transparent dark:text-white dark:hover:bg-white/10';

    const scoreOf = (v) => v || 0;
    // 大比分只在該週結束後才標出領先方（比賽中不著色）
    const leadSide = activeMatchup && isPastWeek ? (scoreOf(activeMatchup.score_a) > scoreOf(activeMatchup.score_b) ? 1 : scoreOf(activeMatchup.score_a) < scoreOf(activeMatchup.score_b) ? 2 : 0) : 0;

    // 類別列：左值｜類別｜右值
    const CategoryRow = ({ left, right, label, leftClass, rightClass, muted = false, weight }) => (
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-slate-100 px-3 py-2.5 last:border-0 dark:border-white/5 sm:gap-4 sm:px-6">
            <div className={`text-right font-mono text-base sm:text-xl ${muted ? 'text-slate-400 dark:text-slate-500' : ''}`}><span className={leftClass}>{left}</span></div>
            <div className="min-w-[56px] text-center sm:min-w-[84px]">
                <span className="text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400 sm:text-sm">{label}</span>
                {weight !== undefined && <span className="ml-1 text-xs font-bold text-amber-500">x{weight}</span>}
            </div>
            <div className={`text-left font-mono text-base sm:text-xl ${muted ? 'text-slate-400 dark:text-slate-500' : ''}`}><span className={rightClass}>{right}</span></div>
        </div>
    );

    // 球員數據表（四張表共用）
    const renderPlayerTable = ({ managerName, kindLabel, rows, columns, accent, emptyText }) => (
        <div>
            <h3 className="mb-2 flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white sm:mb-3 sm:text-lg">
                <span className={`h-5 w-1.5 shrink-0 rounded-full ${accent}`} />
                <span className="min-w-0 truncate" title={managerName}>{managerName}</span>
                <span className="shrink-0">・{kindLabel}</span>
            </h3>
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
                <table className="w-full min-w-max text-sm">
                    <thead>
                        <tr className="bg-slate-100 text-xs text-slate-500 dark:bg-white/5 dark:text-slate-400">
                            <th className="sticky left-0 z-10 bg-slate-100 px-3 py-2 text-left font-bold dark:bg-slate-800">球員</th>
                            {columns.map((col) => (
                                <th key={col} className={`px-2 py-2 text-center font-bold ${col === 'FP' ? 'text-amber-500' : ''}`}>{col}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {rows.map((stat, idx) => (
                            <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-white/5">
                                <td className="sticky left-0 z-[5] whitespace-nowrap bg-white px-3 py-2 dark:bg-slate-900">
                                    <span className="flex items-center gap-2">
                                        <PlayerAvatar player={{ player_id: stat.player_id, name: stat.player_name, team: stat.player_team }} size="h-7 w-7" textSize="text-xs" />
                                        <span className="font-medium text-slate-900 dark:text-white">{stat.player_name}</span>
                                        <span className={`text-xs font-bold ${getTeamColor(stat.player_team)}`}>{getTeamAbbr(stat.player_team)}</span>
                                    </span>
                                </td>
                                {columns.map((col) => (
                                    <td key={col} className={`px-2 py-2 text-center font-mono ${col === 'FP' ? 'font-black text-amber-500' : 'text-slate-700 dark:text-slate-300'}`}>{getStatValue(stat, col)}</td>
                                ))}
                            </tr>
                        ))}
                        {rows.length === 0 && (
                            <tr><td colSpan={columns.length + 1} className="py-4 text-center text-sm italic text-slate-500">{emptyText}</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );

    const battingRows = (managerId) => viewPlayerStats.batting
        .filter(s => s.manager_id === managerId && s.gp > 0)
        .sort((a, b) => (b.ab || 0) - (a.ab || 0));
    const pitchingRows = (managerId) => viewPlayerStats.pitching
        .filter(s => s.manager_id === managerId && s.app > 0)
        .sort((a, b) => (b.outs || 0) - (a.outs || 0));

    return (
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:space-y-6 sm:py-8">
            {/* 標題與週次切換 */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <h1 className="text-2xl font-black text-slate-900 dark:text-white sm:text-3xl">對戰</h1>
                </div>
                <div className="relative flex items-center rounded-full border border-slate-200 bg-white p-1 shadow-sm dark:border-white/10 dark:bg-slate-900">
                    <button onClick={() => goWeek(-1)} disabled={currentWeekIndex <= 0 || loading} className={weekNavBtn} aria-label="上一週">
                        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                    </button>

                    <button onClick={() => setWeekDropdownOpen(!weekDropdownOpen)} className="group flex min-w-[130px] flex-col items-center rounded-2xl px-3 py-1 transition-colors hover:bg-slate-100 dark:hover:bg-white/5 sm:min-w-[170px]">
                        <span className="flex items-center gap-1.5 text-sm font-black text-slate-900 dark:text-white sm:text-base">
                            第 {selectedWeek || '-'} 週
                            <svg className={`h-4 w-4 text-slate-400 transition-transform ${weekDropdownOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                        </span>
                        {selectedWeekMeta && <span className="text-[11px] font-bold text-cyan-600 dark:text-cyan-300">{formatWeekRange(selectedWeekMeta)}</span>}
                    </button>

                    <button onClick={() => goWeek(1)} disabled={currentWeekIndex >= availableWeeks.length - 1 || loading} className={weekNavBtn} aria-label="下一週">
                        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                    </button>

                    {weekDropdownOpen && (
                        <>
                            <div className="fixed inset-0 z-[100]" onClick={() => setWeekDropdownOpen(false)} />
                            <div className="fixed left-1/2 top-1/2 z-[101] w-[calc(100vw-2rem)] max-w-[320px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900 sm:absolute sm:left-1/2 sm:top-full sm:mt-3 sm:w-[280px] sm:translate-y-0">
                                <div className="max-h-[60vh] space-y-1 overflow-y-auto p-2 sm:max-h-[400px]">
                                    {scheduleData.map((week) => {
                                        const active = parseInt(selectedWeek) === week.week_number;
                                        return (
                                            <button
                                                key={week.week_number}
                                                onClick={() => { setSelectedWeek(week.week_number.toString()); setWeekDropdownOpen(false); }}
                                                className={`flex w-full flex-col items-start rounded-xl border px-4 py-2.5 transition-colors ${active ? 'border-cyan-500/50 bg-cyan-500/10' : 'border-transparent hover:bg-slate-100 dark:hover:bg-white/5'}`}
                                            >
                                                <span className="flex w-full items-center justify-between">
                                                    <span className="text-sm font-black text-slate-900 dark:text-white">第 {week.week_number} 週</span>
                                                    {active && <span className="h-2 w-2 rounded-full bg-cyan-500" />}
                                                </span>
                                                <span className="mt-0.5 flex items-center gap-2">
                                                    <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{formatWeekRange(week)}</span>
                                                    {weekTypeBadge(week.week_type)}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>

            <BoxModeBar
                active={boxActive}
                onToggle={() => setUseBox((v) => !v)}
                disabled={!weekIncludesToday || archived}
                disabledReason="只有「今天落在這一週」才能使用即時數據。"
                loading={todayBoxLoading}
                status={boxRtStatus}
                lastAt={boxLastAt}
                intervalSec={boxIntervalSec}
                phase={boxPhase}
               
            />

            {selectedIsPlayoffWeek && playoffPlan?.enabled && (!playoffPlan.legacy || playoffPlan.status !== 'finished') && (
                <PlayoffBracket plan={playoffPlan} myManagerId={currentManagerId} className="" />
            )}

            {/* 對戰列表 */}
            {loading ? (
                <div className="flex h-56 w-full flex-col items-center justify-center gap-4 rounded-3xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/60">
                    <div className="h-14 w-14 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
                    <span className="text-sm font-bold text-slate-500 dark:text-slate-400">載入對戰中…</span>
                </div>
            ) : matchups.length > 0 && (
                <div className="flex gap-3 overflow-x-auto pb-2">
                    {viewMatchups.map((match, idx) => ({ match, idx, mine: !!currentManagerId && (match.manager1_id === currentManagerId || match.manager2_id === currentManagerId) }))
                        // 我的對戰排第一個（其餘維持原順序）；idx 仍是原本的索引，選取不受影響
                        .sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || a.idx - b.idx)
                        .map(({ match, idx, mine: isMine }) => {
                        const isSelected = idx === selectedMatchupIndex;
                        return (
                            <button
                                key={idx}
                                onClick={() => setSelectedMatchupIndex(idx)}
                                className={`w-[220px] shrink-0 rounded-xl border p-3 text-left transition-colors sm:w-[270px] ${isSelected
                                    ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500'
                                    : 'border-slate-200 bg-white hover:border-cyan-500/50 dark:border-white/10 dark:bg-slate-900/60'}`}
                            >
                                {isMine && <div className="mb-1 text-[10px] font-black tracking-wider text-cyan-600 dark:text-cyan-300">我的對戰</div>}
                                <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_minmax(0,1fr)] items-center gap-2 text-sm">
                                    <div className="flex min-w-0 flex-col gap-0.5">
                                        <span title={match.manager1.nickname} className="line-clamp-2 [overflow-wrap:anywhere] text-xs font-semibold leading-tight text-slate-900 dark:text-white sm:text-sm">{match.manager1.nickname}</span>
                                        <span className="truncate text-xs font-bold text-cyan-600 dark:text-cyan-300">{match.manager1.record}</span>
                                    </div>
                                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1 font-mono text-sm font-bold text-slate-900 dark:text-white">
                                        <span className="text-right">{match.score_a || 0}</span>
                                        <span className="text-slate-400">-</span>
                                        <span className="text-left">{match.score_b || 0}</span>
                                    </div>
                                    <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
                                        <span title={match.manager2.nickname} className="line-clamp-2 [overflow-wrap:anywhere] text-xs font-semibold leading-tight text-slate-900 dark:text-white sm:text-sm">{match.manager2.nickname}</span>
                                        <span className="truncate text-xs font-bold text-cyan-600 dark:text-cyan-300">{match.manager2.record}</span>
                                    </div>
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}

            {!loading && matchups.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-12 text-center dark:border-white/15">
                    <p className="font-bold text-slate-700 dark:text-slate-200">這一週還沒有對戰</p>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{selectedIsPlayoffWeek ? '季後賽對戰會在例行賽結束、種子確定後自動產生（上方對戰圖是預排賽程）。' : '對戰表會在選秀完成後自動產生。'}</p>
                </div>
            ) : !loading && activeMatchup && (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70">
                    {/* 比分板：淺色米色、深色維持深底 */}
                    <div className="relative overflow-hidden bg-beige-100 px-3 py-5 text-slate-900 dark:bg-slate-950 dark:text-white sm:px-6 sm:py-7">
                        <div className="pointer-events-none absolute -top-16 left-1/2 h-48 w-48 -translate-x-1/2 rounded-full bg-amber-400/25 blur-3xl dark:bg-cyan-500/20" />
                        <div className="relative grid grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_13rem_minmax(0,1fr)] sm:gap-4 md:px-6">
                            <div className="min-w-0 max-w-[9.5rem] sm:max-w-[15rem]">
                                <span title={activeMatchup.manager1.nickname} className="line-clamp-2 [overflow-wrap:anywhere] text-sm font-bold leading-tight sm:text-xl">{activeMatchup.manager1.nickname}</span>
                                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span className="line-clamp-1 min-w-0 [overflow-wrap:anywhere] text-[11px] leading-tight text-slate-500 dark:text-slate-400 sm:text-sm">{activeMatchup.manager1.team_name}</span>
                                    <RecordChip record={activeMatchup.manager1.record} />
                                </div>
                            </div>

                            {/* 中間固定寬度、三欄：VS 永遠在正中間，比分位數變多也不會把 VS 推開 */}
                            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-1 sm:gap-4">
                                <span className={`text-right font-mono text-3xl font-black sm:text-5xl ${leadSide === 1 ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-900 dark:text-white'}`}>{activeMatchup.score_a || 0}</span>
                                <span className="text-sm font-bold text-slate-400 dark:text-slate-500 sm:text-lg">VS</span>
                                <span className={`text-left font-mono text-3xl font-black sm:text-5xl ${leadSide === 2 ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-900 dark:text-white'}`}>{activeMatchup.score_b || 0}</span>
                            </div>

                            <div className="ml-auto flex min-w-0 max-w-[9.5rem] flex-col items-end text-right sm:max-w-[15rem]">
                                <span title={activeMatchup.manager2.nickname} className="line-clamp-2 [overflow-wrap:anywhere] text-sm font-bold leading-tight sm:text-xl">{activeMatchup.manager2.nickname}</span>
                                <div className="mt-1 flex min-w-0 flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5">
                                    <RecordChip record={activeMatchup.manager2.record} />
                                    <span className="line-clamp-1 min-w-0 [overflow-wrap:anywhere] text-[11px] leading-tight text-slate-500 dark:text-slate-400 sm:text-sm">{activeMatchup.manager2.team_name}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* 分頁 */}
                    <div className="flex justify-center border-b border-slate-200 dark:border-white/10">
                        {[
                            { key: 'categories', label: '項目比較' },
                            { key: 'stats', label: '球員數據' },
                        ].map((tab) => (
                            <button
                                key={tab.key}
                                onClick={() => setActiveTab(tab.key)}
                                className={`border-b-2 px-5 py-3 text-sm font-bold transition-colors sm:px-8 ${activeTab === tab.key
                                    ? 'border-cyan-500 bg-cyan-500/5 text-cyan-600 dark:text-cyan-300'
                                    : 'border-transparent text-slate-500 hover:text-cyan-600 dark:text-slate-400 dark:hover:text-cyan-300'}`}
                            >
                                {tab.label}
                            </button>
                        ))}
                        <span className="flex items-center pl-3 text-slate-400"><ScoringTypeInfo type={scroingSettings?.scoring_type} /></span>
                    </div>

                    {/* 項目比較 */}
                    {activeTab === 'categories' && (
                        <div>
                            <div className="bg-slate-50 py-2 text-center text-xs font-black tracking-[0.2em] text-slate-500 dark:bg-white/5 dark:text-slate-400">打者</div>
                            {/* AB：不是計分項目時才顯示（僅供參考） */}
                            {!scroingSettings?.batter_categories?.some(cat => getAbbr(cat).toLowerCase() === 'ab') && (
                                <CategoryRow muted label="AB" left={activeMatchup.manager1_stats.b_ab || 0} right={activeMatchup.manager2_stats.b_ab || 0} />
                            )}
                            {scroingSettings?.batter_categories?.map(cat => {
                                const dbCol = getDbCol(cat, 'batter');
                                const val1 = activeMatchup.manager1_stats[dbCol];
                                const val2 = activeMatchup.manager2_stats[dbCol];
                                const weight = scroingSettings?.category_weights?.batter?.[cat];
                                const storedW = storedWinner(dbCol);
                                const winner = storedW !== undefined ? storedW : getWinningValue(val1, val2, dbCol, activeMatchup.manager1_stats, activeMatchup.manager2_stats);
                                return (
                                    <CategoryRow
                                        key={cat}
                                        label={getAbbr(cat)}
                                        weight={isFantasyPoints ? weight : undefined}
                                        left={formatStat(val1, dbCol, activeMatchup.manager1_stats)}
                                        right={formatStat(val2, dbCol, activeMatchup.manager2_stats)}
                                        leftClass={winner === 1 ? WIN_CLASS : LOSE_CLASS}
                                        rightClass={winner === 2 ? WIN_CLASS : LOSE_CLASS}
                                    />
                                );
                            })}

                            <div className="mt-2 bg-slate-50 py-2 text-center text-xs font-black tracking-[0.2em] text-slate-500 dark:bg-white/5 dark:text-slate-400">投手</div>
                            {(manager1PitchingJudged || manager2PitchingJudged) && (
                                <div className="border-b border-slate-100 bg-red-500/5 px-4 py-2 text-center text-xs text-red-600 dark:border-white/5 dark:text-red-300">
                                    {[manager1PitchingJudged && activeMatchup.manager1.nickname, manager2PitchingJudged && activeMatchup.manager2.nickname].filter(Boolean).join('、')} 的投球局數未達 {minPitchingInnings} 局（紅色標示），投球項目以落敗計算
                                </div>
                            )}
                            {/* IP：不是計分項目時才顯示（僅供參考） */}
                            {!scroingSettings?.pitcher_categories?.some(cat => getAbbr(cat).toLowerCase() === 'ip') && (
                                <CategoryRow
                                    muted
                                    label="IP"
                                    left={formatStatDisplayValue(activeMatchup.manager1_stats.p_ip || 0, 'IP')}
                                    right={formatStatDisplayValue(activeMatchup.manager2_stats.p_ip || 0, 'IP')}
                                    leftClass={manager1PitchingJudged ? 'rounded-md bg-red-600 px-2 font-black text-white' : ''}
                                    rightClass={manager2PitchingJudged ? 'rounded-md bg-red-600 px-2 font-black text-white' : ''}
                                />
                            )}
                            {scroingSettings?.pitcher_categories?.map(cat => {
                                const dbCol = getDbCol(cat, 'pitcher');
                                const val1 = activeMatchup.manager1_stats[dbCol];
                                const val2 = activeMatchup.manager2_stats[dbCol];
                                const weight = scroingSettings?.category_weights?.pitcher?.[cat];
                                const stored = storedWinner(dbCol);
                                let winner = stored !== undefined ? stored : getWinningValue(val1, val2, dbCol, activeMatchup.manager1_stats, activeMatchup.manager2_stats);

                                // 固定資料已經把「投球局數未達下限」的判定算進勝負，不需要再改一次
                                if (stored === undefined && isPastWeek) {
                                    if (manager1PitchingJudged && manager2PitchingJudged) {
                                        winner = null;
                                    } else if (manager1PitchingJudged && !manager2PitchingJudged) {
                                        winner = 2;
                                    } else if (manager2PitchingJudged && !manager1PitchingJudged) {
                                        winner = 1;
                                    }
                                }

                                return (
                                    <CategoryRow
                                        key={cat}
                                        label={getAbbr(cat)}
                                        weight={isFantasyPoints ? weight : undefined}
                                        left={formatStat(val1, dbCol, activeMatchup.manager1_stats)}
                                        right={formatStat(val2, dbCol, activeMatchup.manager2_stats)}
                                        leftClass={getPitchingValueCellClass({ side: 1, dbCol, winner })}
                                        rightClass={getPitchingValueCellClass({ side: 2, dbCol, winner })}
                                    />
                                );
                            })}
                        </div>
                    )}

                    {/* 球員數據 */}
                    {activeTab === 'stats' && (
                        <div className="p-4 sm:p-6">
                            {archived ? (
                                <div data-testid="archived-notice" className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
                                    <p className="text-base font-bold text-slate-700 dark:text-slate-200">這是已結束的賽季</p>
                                    <p className="mt-1">沒有每日陣容明細，所以沒有這一週的球員數據。上面「項目比較」的數據與勝負都完整保留。</p>
                                </div>
                            ) : playerStatsLoading ? (
                                <div className="flex flex-col items-center justify-center py-12">
                                    <div className="mb-4 h-12 w-12 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
                                    <span className="font-bold text-slate-500 dark:text-slate-400">載入球員數據中…</span>
                                </div>
                            ) : (
                                <div className="space-y-8">
                                    {renderPlayerTable({ managerName: activeMatchup.manager1.nickname, kindLabel: '打者', rows: battingRows(activeMatchup.manager1_id), columns: batterColumns, accent: 'bg-cyan-500', emptyText: '還沒有打者數據' })}
                                    {renderPlayerTable({ managerName: activeMatchup.manager2.nickname, kindLabel: '打者', rows: battingRows(activeMatchup.manager2_id), columns: batterColumns, accent: 'bg-sky-500', emptyText: '還沒有打者數據' })}
                                    {renderPlayerTable({ managerName: activeMatchup.manager1.nickname, kindLabel: '投手', rows: pitchingRows(activeMatchup.manager1_id), columns: pitcherColumns, accent: 'bg-cyan-500', emptyText: '還沒有投手數據' })}
                                    {renderPlayerTable({ managerName: activeMatchup.manager2.nickname, kindLabel: '投手', rows: pitchingRows(activeMatchup.manager2_id), columns: pitcherColumns, accent: 'bg-sky-500', emptyText: '還沒有投手數據' })}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
