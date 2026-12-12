import StatSkeleton from '@/components/StatSkeleton';
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import PlayerDetailModal from '../../../components/PlayerDetailModal';
import { getLeagueOverview } from '@/lib/client/leagueOverviewClient';
import { formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots';
import TradeProposalDialog from '@/components/TradeProposalDialog';
import PlayerAvatar from '@/components/PlayerAvatar';
import ScrollStrip from '@/components/ScrollStrip';
import Dropdown from '@/components/Dropdown';

// 打者／投手合計：上面一條色塊標題（打者＝粉紅、投手＝橘）加人數說明，下面是每項合計的小方塊（橫跨整個寬度），和球員的數據方塊同樣的樣式；
// 項目多時可以橫向捲動（右邊淡出提示還有更多）。
const TOTALS_TONE = {
    batter: { box: 'border-pink-500/25 bg-pink-500/[0.06]', head: 'bg-pink-500/20 text-pink-800 dark:text-pink-100', sub: 'text-pink-700 dark:text-pink-300/80', value: 'text-pink-800 dark:text-pink-100' },
    pitcher: { box: 'border-orange-500/25 bg-orange-500/[0.06]', head: 'bg-orange-500/20 text-orange-800 dark:text-orange-100', sub: 'text-orange-700 dark:text-orange-300/80', value: 'text-orange-800 dark:text-orange-100' },
};

function TotalsPanel({ kind, title, count, items }) {
    const tone = TOTALS_TONE[kind];
    return (
        <div data-testid={`totals-${kind}`} className={`mb-3 overflow-hidden rounded-xl border ${tone.box}`}>
            {/* 上面：標題＋說明；下面：數據橫跨整個寬度 */}
            <div className={`flex items-center gap-2 px-3 py-1.5 ${tone.head}`}>
                <span className="text-sm font-black leading-none tracking-wide">{title}</span>
                <span className={`text-[11px] font-bold leading-none ${tone.sub}`}>合計・{count} 人</span>
            </div>
            <div className="px-2 py-2">
                <ScrollStrip className="flex items-stretch gap-1.5">
                    {items.map((item) => {
                        const num = parseFloat(item.value);
                        const zero = item.value === '-' || (Number.isFinite(num) && num === 0); // 0、0.0、0.00、.000 都算零，顏色調暗
                        return (
                            <div key={`${kind}-total-${item.abbr}`} data-testid="totals-tile" className="flex min-w-[2.6rem] shrink-0 flex-col items-center rounded-md bg-slate-100 dark:bg-slate-900/60 px-2 py-1">
                                <span className="text-[9px] font-semibold leading-none tracking-wide text-slate-500">{item.abbr}</span>
                                <span className={`mt-0.5 font-mono text-sm font-bold leading-tight ${zero ? 'text-slate-400 dark:text-slate-600' : tone.value}`}>{item.value}</span>
                            </div>
                        );
                    })}
                </ScrollStrip>
            </div>
        </div>
    );
}

function toAbbr(team) {
    switch (team) {
        case '統一獅': return 'UL';
        case '富邦悍將': return 'FG';
        case '樂天桃猿': return 'RM';
        case '中信兄弟': return 'B';
        case '味全龍': return 'W';
        case '台鋼雄鷹': return 'TSG';
        default: return team || 'FA';
    }
}

function formatTime(timeStr) {
    if (!timeStr) return '';
    try {
        if (timeStr.includes('T') || (timeStr.length > 5 && timeStr.includes('-') && !timeStr.startsWith('0'))) {
            const dt = new Date(timeStr);
            if (!isNaN(dt.getTime())) {
                const h = String(dt.getHours()).padStart(2, '0');
                const m = String(dt.getMinutes()).padStart(2, '0');
                return `${h}:${m}`;
            }
        }
        return timeStr.substring(0, 5);
    } catch {
        return timeStr.substring(0, 5);
    }
}

function formatDate(dateStr) {
    if (!dateStr) return '';
    const [, m, d] = dateStr.split('-');
    return `${parseInt(m)}/${parseInt(d)}`;
}

function getTodayTW() {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    return `${year}-${month}-${day}`;
}

export default function LeagueDailyRoster({
    leagueId,
    members,
    initialSchedule = null,
    initialLeagueSettings = null,
    initialLeagueStatus = '',
    initialWatchedIds = null,
    initialOwnerships = null,
    initialStartingStatus = null,
    onAdd,
    onDrop,
    onTrade,
    refreshKey = 0,          // 加入／放棄成功後 +1，讓每日陣容重新載入
    isPlayerLocked,          // (player) => 是否在進行中的交易裡
}) {
    const [selectedDate, setSelectedDate] = useState('');
    const [dnpIds, setDnpIds] = useState(() => new Set()); // 球隊已登錄當天數據、但沒有上場的球員
    const [minorIds, setMinorIds] = useState(() => new Set()); // 球隊已登錄當天數據、球員在二軍期間
    const [availableDates, setAvailableDates] = useState([]);
    const [selectedManagerId, setSelectedManagerId] = useState('');
    const [rosterData, setRosterData] = useState({ batters: [], pitchers: [] });
    const [actualDate, setActualDate] = useState('');
    const [loading, setLoading] = useState(false);

    // Stats state keyed by player_id (fallback: player_name)
    const [batterStats, setBatterStats] = useState({});
    const [pitcherStats, setPitcherStats] = useState({});
    const [statsLoading, setStatsLoading] = useState(false);
    const [batterStatCategories, setBatterStatCategories] = useState([]);
    const [pitcherStatCategories, setPitcherStatCategories] = useState([]);
    const [scoringType, setScoringType] = useState('');

    // Date Picker State
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [viewDate, setViewDate] = useState(new Date());
    const dateControlRef = useRef(null);
    const [pickerPosition, setPickerPosition] = useState({ top: 0, left: 0 });

    const [selectedPlayerModal, setSelectedPlayerModal] = useState(null);

    // Watch state
    const [watchedPlayerIds, setWatchedPlayerIds] = useState(new Set(initialWatchedIds || []));
    const [myManagerId, setMyManagerId] = useState(null);

    // Trade Modal State
    const [showTradeModal, setShowTradeModal] = useState(false);
    const [tradeTargetManagerId, setTradeTargetManagerId] = useState(null);
    const [selectedMyPlayers, setSelectedMyPlayers] = useState([]);
    const [selectedTheirPlayers, setSelectedTheirPlayers] = useState([]);
    const [tradeLoading, setTradeLoading] = useState(false);
    const [isFetchingTradeData, setIsFetchingTradeData] = useState(false);
    const [tradeMyRoster, setTradeMyRoster] = useState([]);
    const [tradeTheirRoster, setTradeTheirRoster] = useState([]);
    const [playerMetaMap, setPlayerMetaMap] = useState({});
    const [leagueSettings, setLeagueSettings] = useState({});
    const [ownerships, setOwnerships] = useState(Array.isArray(initialOwnerships) ? initialOwnerships : []);
    const [tradeEndDate, setTradeEndDate] = useState(null);
    const [seasonYear, setSeasonYear] = useState(new Date().getFullYear());
    const [leagueStatus, setLeagueStatus] = useState('');
    const [showTradeSuccessNotification, setShowTradeSuccessNotification] = useState(false);
    const [showTradeErrorNotification, setShowTradeErrorNotification] = useState(false);
    const [tradeSuccessMessage, setTradeSuccessMessage] = useState({ title: '', description: '' });
    const [tradeErrorMessage, setTradeErrorMessage] = useState({ title: '', description: '' });
    const [startingStatus, setStartingStatus] = useState({
        lineupByPlayerId: {},
        lineupTeams: new Set(),
        pitcherPlayerIds: new Set(),
    });
    const skipInitialStartingStatusFetchRef = useRef(false);

    const isDropLockedByGameStart = (player) => {
        if (!player || !player.game_info) return false;
        if (selectedManagerId !== myManagerId) return false;
        if (['BN', 'NA'].includes(player.position)) return false;
        if (player.game_info.is_postponed) return false;

        const targetDate = actualDate || selectedDate;
        if (targetDate !== getTodayTW()) return false;

        if (player.game_info.time) {
            const gameTimeUTC = new Date(player.game_info.time);
            return new Date() >= gameTimeUTC;
        }

        return false;
    };

    // Get current user's manager ID
    useEffect(() => {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const userId = cookie?.split('=')[1];
        if (userId) setMyManagerId(userId);
    }, []);

    useEffect(() => {
        if (Array.isArray(initialWatchedIds)) {
            setWatchedPlayerIds(new Set(initialWatchedIds));
        }
    }, [initialWatchedIds]);

    useEffect(() => {
        if (Array.isArray(initialOwnerships)) {
            setOwnerships(initialOwnerships);
        }
    }, [initialOwnerships]);

    useEffect(() => {
        if (initialStartingStatus && typeof initialStartingStatus === 'object') {
            setStartingStatus({
                lineupByPlayerId: initialStartingStatus.lineup_by_player_id || {},
                lineupTeams: new Set(initialStartingStatus.lineup_teams || []),
                pitcherPlayerIds: new Set((initialStartingStatus.pitcher_player_ids || []).map(String)),
            });
            skipInitialStartingStatusFetchRef.current = true;
        }
    }, [initialStartingStatus]);

    // Fetch watched players
    useEffect(() => {
        if (!leagueId || !myManagerId || Array.isArray(initialWatchedIds)) return;
        const fetchWatched = async () => {
            try {
                const res = await fetch(`/api/watched?league_id=${leagueId}&manager_id=${myManagerId}`);
                const data = await res.json();
                if (data.success && data.watchedIds) {
                    setWatchedPlayerIds(new Set(data.watchedIds));
                }
            } catch (e) {
                console.error('Failed to fetch watched players:', e);
            }
        };
        fetchWatched();
    }, [leagueId, myManagerId, initialWatchedIds]);

    // Toggle watch handler (optimistic update)
    const handleToggleWatch = async (player, isCurrentlyWatched) => {
        if (!myManagerId || !player?.player_id) return;

        // Optimistic update - update UI immediately
        if (isCurrentlyWatched) {
            setWatchedPlayerIds(prev => {
                const next = new Set(prev);
                next.delete(player.player_id);
                return next;
            });
        } else {
            setWatchedPlayerIds(prev => new Set(prev).add(player.player_id));
        }

        try {
            const res = await fetch('/api/watched', {
                method: isCurrentlyWatched ? 'DELETE' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ league_id: leagueId, manager_id: myManagerId, player_id: player.player_id })
            });
            const data = await res.json();
            if (!data.success) {
                // Rollback on failure
                if (isCurrentlyWatched) {
                    setWatchedPlayerIds(prev => new Set(prev).add(player.player_id));
                } else {
                    setWatchedPlayerIds(prev => {
                        const next = new Set(prev);
                        next.delete(player.player_id);
                        return next;
                    });
                }
            }
        } catch (e) {
            console.error('Failed to toggle watch:', e);
            // Rollback on error
            if (isCurrentlyWatched) {
                setWatchedPlayerIds(prev => new Set(prev).add(player.player_id));
            } else {
                setWatchedPlayerIds(prev => {
                    const next = new Set(prev);
                    next.delete(player.player_id);
                    return next;
                });
            }
        }
    };

    // Fetch rosters for trade validation when trade modal opens
    useEffect(() => {
        if (showTradeModal && myManagerId && tradeTargetManagerId) {
            const fetchTradeRosters = async () => {
                setIsFetchingTradeData(true);
                try {
                    const [myRes, theirRes] = await Promise.all([
                        fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}`),
                        fetch(`/api/league/${leagueId}/roster?manager_id=${tradeTargetManagerId}`)
                    ]);
                    const myData = await myRes.json();
                    const theirData = await theirRes.json();
                    if (myData.success) setTradeMyRoster(myData.roster || []);
                    if (theirData.success) setTradeTheirRoster(theirData.roster || []);
                } catch (e) {
                    console.error("Failed to fetch trade rosters", e);
                } finally {
                    setIsFetchingTradeData(false);
                }
            };
            fetchTradeRosters();
        }
    }, [showTradeModal, myManagerId, tradeTargetManagerId, leagueId]);

    // Fetch schedule (for availableDates) + league settings on mount
    useEffect(() => {
        if (!leagueId) return;

        const applyScheduleData = (schedule) => {
            if (!Array.isArray(schedule)) return;

            const dates = [];
            schedule.forEach(week => {
                const start = new Date(week.week_start);
                const end = new Date(week.week_end);
                for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                    dates.push(new Date(d).toISOString().split('T')[0]);
                }
            });
            setAvailableDates(dates);

            if (dates.length > 0) {
                const taiwanNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
                const todayStr = taiwanNow.toISOString().split('T')[0];
                if (dates.includes(todayStr)) setSelectedDate(todayStr);
                else if (todayStr < dates[0]) setSelectedDate(dates[0]);
                else setSelectedDate(dates[dates.length - 1]);
            }
        };

        const applyLeagueSettings = (settings, status = '') => {
            if (!settings || typeof settings !== 'object') return;
            setBatterStatCategories(settings.batter_stat_categories || []);
            setPitcherStatCategories(settings.pitcher_stat_categories || []);
            setScoringType(settings.scoring_type || '');
            setLeagueSettings(settings);
            setTradeEndDate(settings.trade_end_date || null);
            setSeasonYear(settings.season_year || new Date().getFullYear());
            setLeagueStatus(status || '');
        };

        const fetchInit = async () => {
            if (Array.isArray(initialSchedule) && initialSchedule.length > 0) {
                applyScheduleData(initialSchedule);
            } else {
                try {
                    const schedData = await getLeagueOverview(leagueId);
                    if (schedData.success && schedData.schedule) {
                        applyScheduleData(schedData.schedule);
                    }
                } catch (e) { console.error('Failed to fetch schedule:', e); }
            }

            if (initialLeagueSettings && typeof initialLeagueSettings === 'object' && Object.keys(initialLeagueSettings).length > 0) {
                applyLeagueSettings(initialLeagueSettings, initialLeagueStatus);
            } else {
                try {
                    const settRes = await fetch(`/api/league-settings?league_id=${leagueId}`);
                    const settData = await settRes.json();
                    if (settData.success && settData.data) {
                        applyLeagueSettings(settData.data, settData.status || '');
                    }
                } catch (e) { console.error('Failed to fetch league settings:', e); }
            }

            if (!Array.isArray(initialOwnerships)) {
                // Fetch ownerships for trade
                try {
                    const ownRes = await fetch(`/api/league/${leagueId}/ownership`);
                    const ownData = await ownRes.json();
                    if (ownData.success) {
                        setOwnerships(ownData.ownerships || []);
                    }
                } catch (e) { console.error('Failed to fetch ownerships:', e); }
            }
        };
        fetchInit();
    }, [leagueId, initialSchedule, initialLeagueSettings, initialLeagueStatus, initialOwnerships]);

    // Fetch Roster
    useEffect(() => {
        const fetchRoster = async () => {
            if (!leagueId || !selectedManagerId) {
                setRosterData({ batters: [], pitchers: [] });
                setActualDate('');
                return;
            }

            setLoading(true);
            try {
                const response = await fetch(`/api/league/${leagueId}/roster?manager_id=${selectedManagerId}&game_date=${selectedDate}`);
                const data = await response.json();

                if (data.success) {
                    const sortedRoster = data.roster || [];
                    // Save actual date returned (may differ if clamped)
                    setActualDate(data.date || selectedDate);

                    const batterPos = ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util'];
                    const pitcherPos = ['SP', 'RP', 'P'];
                    const pRoster = [];
                    const bRoster = [];

                    sortedRoster.forEach(item => {
                        const isPitcherPos = pitcherPos.includes(item.position);
                        const isBatterPos = batterPos.includes(item.position);
                        if (isPitcherPos) pRoster.push(item);
                        else if (isBatterPos) bRoster.push(item);
                        else if (item.batter_or_pitcher === 'pitcher') pRoster.push(item);
                        else bRoster.push(item);
                    });

                    setRosterData({ batters: bRoster, pitchers: pRoster });
                }
            } catch (error) {
                console.error('Error fetching daily roster:', error);
            } finally {
                setLoading(false);
            }
        };

        fetchRoster();
    }, [leagueId, selectedManagerId, selectedDate, refreshKey]);

    // Fetch stats — always use daily APIs for per-day data
    useEffect(() => {
        if (!selectedManagerId || !selectedDate) {
            setBatterStats({});
            setPitcherStats({});
            return;
        }

        const fetchStats = async () => {
            setStatsLoading(true);
            try {
                const batterStatsMap = {};
                const pitcherStatsMap = {};
                const [batterRes, pitcherRes] = await Promise.all([
                    fetch('/api/playerStats/daily-batting', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ date: selectedDate, league_id: leagueId })
                    }),
                    fetch('/api/playerStats/daily-pitching', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ date: selectedDate, league_id: leagueId })
                    })
                ]);
                const batterData = await batterRes.json();
                const pitcherData = await pitcherRes.json();
                if (Array.isArray(batterData)) {
                    batterData.forEach((s) => {
                        if (s.player_id) batterStatsMap[String(s.player_id)] = s;
                        else if (s.player_name) batterStatsMap[s.player_name] = s;
                    });
                }
                if (Array.isArray(pitcherData)) {
                    pitcherData.forEach((s) => {
                        if (s.player_id) pitcherStatsMap[String(s.player_id)] = s;
                        else if (s.player_name) pitcherStatsMap[s.player_name] = s;
                    });
                }
                setBatterStats(batterStatsMap);
                setPitcherStats(pitcherStatsMap);
            } catch (e) {
                console.error('Failed to fetch stats:', e);
                setBatterStats({});
                setPitcherStats({});
            } finally {
                setStatsLoading(false);
            }
        };
        fetchStats();
    }, [selectedManagerId, selectedDate]);

    useEffect(() => {
        if (!selectedDate) return;
        if (skipInitialStartingStatusFetchRef.current) {
            skipInitialStartingStatusFetchRef.current = false;
            return;
        }
        const fetchStartingStatus = async () => {
            try {
                const res = await fetch(`/api/starting-status?date=${selectedDate}`);
                const data = await res.json();
                if (!data.success) return;

                setStartingStatus({
                    lineupByPlayerId: data.lineup_by_player_id || {},
                    lineupTeams: new Set(data.lineup_teams || []),
                    pitcherPlayerIds: new Set((data.pitcher_player_ids || []).map(String)),
                });
            } catch (err) {
                console.error('Failed to fetch starting status:', err);
            }
        };

        fetchStartingStatus();
    }, [selectedDate]);

    const handleDateChange = (days) => {
        const currentIdx = availableDates.indexOf(selectedDate);
        if (currentIdx === -1) return;
        const nextIdx = currentIdx + days;
        if (nextIdx >= 0 && nextIdx < availableDates.length) {
            setSelectedDate(availableDates[nextIdx]);
        }
    };

    const canGoPrev = availableDates.length > 0 && selectedDate !== availableDates[0];
    const canGoNext = availableDates.length > 0 && selectedDate !== availableDates[availableDates.length - 1];

    const getTeamColor = (team) => {
        switch (team) {
            case '統一獅': return 'text-orange-600 dark:text-orange-400';
            case '富邦悍將': return 'text-blue-600 dark:text-blue-400';
            case '台鋼雄鷹': return 'text-green-600 dark:text-green-400';
            case '味全龍': return 'text-red-600 dark:text-red-400';
            case '樂天桃猿': return 'text-rose-600 dark:text-rose-400';
            case '中信兄弟': return 'text-yellow-600 dark:text-yellow-400';
            default: return !team ? 'text-lime-500 dark:text-lime-400' : 'text-slate-500 dark:text-slate-400';
        }
    };

    // 選到的日期：球隊已登錄比賽、球員沒有數據 → 顯示「未上場」
    useEffect(() => {
        if (!selectedDate) { setDnpIds(new Set()); setMinorIds(new Set()); return; }
        let cancelled = false;
        fetch(`/api/playerStats/game-day-status?date=${selectedDate}`)
            .then((r) => r.json())
            .then((d) => { if (!cancelled) { setDnpIds(new Set((d?.dnp_player_ids || []).map(String))); setMinorIds(new Set((d?.minor_player_ids || []).map(String))); } })
            .catch(() => { if (!cancelled) { setDnpIds(new Set()); setMinorIds(new Set()); } });
        return () => { cancelled = true; };
    }, [selectedDate]);

    const parseStatKey = (cat) => {
        const matches = cat.match(/\(([^)]+)\)/g);
        return matches ? matches[matches.length - 1].replace(/[()]/g, '') : cat;
    };

    const getStatValue = (player, statKey) => {
        if (!player) return '-';
        
        // Determine stats map based on player type
        const playerType = (player.batter_or_pitcher || '').toLowerCase();
        const isPitcher = playerType === 'pitcher' || ['SP', 'RP', 'P'].includes(player.position);
        
        const statsMap = isPitcher ? pitcherStats : batterStats;
        const row = statsMap[String(player.player_id)] || statsMap[player.name];
        
        if (!row) return '-';
        const key = parseStatKey(statKey).toLowerCase();
        const val = row[key];
        if (isInfiniteRate(parseStatKey(statKey), row)) return 'INF';
        if (val === undefined || val === null) return '-';
        const formatted = formatStatDisplayValue(val, parseStatKey(statKey));
        if (formatted !== val) return formatted;
        if (Number(val) === 0) return <span className="text-slate-400 dark:text-slate-600">0</span>;
        return val;
    };

    const isFantasyPoints = scoringType === 'Head-to-Head Fantasy Points';

    const displayBatterCats = (() => {
        const base = batterStatCategories.length > 0 && !batterStatCategories.some(c => parseStatKey(c) === 'AB')
            ? ['At Bats (AB)', ...batterStatCategories]
            : batterStatCategories;
        return isFantasyPoints ? ['Fantasy Points (FP)', ...base] : base;
    })();

    const displayPitcherCats = (() => {
        const base = pitcherStatCategories.length > 0 && !pitcherStatCategories.some(c => parseStatKey(c) === 'IP')
            ? ['Innings Pitched (IP)', ...pitcherStatCategories]
            : pitcherStatCategories;
        return isFantasyPoints ? ['Fantasy Points (FP)', ...base] : base;
    })();

    const parseBaseballIpToOuts = (value) => {
        if (value === null || value === undefined || value === '') return null;
        const parsed = Number(value);
        if (!Number.isFinite(parsed)) return null;
        return Math.floor(parsed) * 3 + Math.round((parsed % 1) * 10);
    };

    const formatOutsToIp = (outs) => {
        const safeOuts = Number.isFinite(outs) ? outs : 0;
        return `${Math.floor(safeOuts / 3)}.${safeOuts % 3}`;
    };

    const formatCategoryTotal = (abbr, value) => {
        if (value === 'INF') return 'INF';
        if (abbr === 'IP') return formatOutsToIp(value);
        if (abbr === 'FP') return Number(value || 0).toFixed(2);

        const formatted = formatStatDisplayValue(value, abbr);
        if (formatted !== value) return formatted;

        const threeDecimals = new Set(['AVG', 'OBP', 'SLG', 'OPS', 'OBPA', 'WIN%']);
        const twoDecimals = new Set(['ERA', 'WHIP', 'K/9', 'BB/9', 'K/BB', 'H/9']);

        if (threeDecimals.has(abbr)) return Number(value || 0).toFixed(3);
        if (twoDecimals.has(abbr)) return Number(value || 0).toFixed(2);

        const rounded = Math.round(Number(value || 0));
        return Math.abs(Number(value || 0) - rounded) < 0.000001 ? String(rounded) : Number(value || 0).toFixed(2);
    };

    const isStarterSlot = (position) => {
        const slot = String(position || '').toUpperCase();
        return slot !== 'BN' && slot !== 'NA';
    };

    const computeCategoryTotals = (players, categories) => {
        const validPlayers = (players || []).filter(
            (p) => p && p.player_id && p.player_id !== 'empty' && isStarterSlot(p.position)
        );

        const sums = {
            gp: 0, pa: 0, ab: 0, h: 0, bb: 0, hbp: 0, sh: 0, sf: 0, tb: 0,
            ['1b']: 0, ['2b']: 0, ['3b']: 0, xbh: 0, cyc: 0,
            er: 0, k: 0, tbf: 0, w: 0, l: 0,
            fp: 0, r: 0, hr: 0, rbi: 0, sb: 0, cs: 0, gidp: 0,
            app: 0, gs: 0, rapp: 0, pc: 0, sv: 0, hld: 0, rw: 0, rl: 0, ra: 0,
            hr_p: 0, bb_p: 0, ibb: 0, hbp_p: 0, qs: 0, cg: 0, sho: 0, pg: 0, nh: 0,
            outs: 0,
        };

        const addNum = (field, raw) => {
            const num = Number(raw);
            if (Number.isFinite(num)) sums[field] += num;
        };

        validPlayers.forEach((p) => {
            // Determine stats map based on player type
            const playerType = (p.batter_or_pitcher || '').toLowerCase();
            const isPitcher = playerType === 'pitcher' || ['SP', 'RP', 'P'].includes(p.position);
            
            const statsMap = isPitcher ? pitcherStats : batterStats;
            const row = statsMap[String(p.player_id)] || statsMap[p.name];
            
            if (!row) return;

            addNum('gp', row.gp);
            addNum('pa', row.pa);
            addNum('ab', row.ab);
            addNum('h', row.h);
            addNum('bb', row.bb);
            addNum('hbp', row.hbp);
            addNum('sh', row.sh);
            addNum('sf', row.sf);
            addNum('tb', row.tb);
            addNum('1b', row['1b']);
            addNum('2b', row['2b']);
            addNum('3b', row['3b']);
            addNum('xbh', row.xbh);
            addNum('cyc', row.cyc);

            addNum('er', row.er);
            addNum('k', row.k);
            addNum('tbf', row.tbf);
            addNum('w', row.w);
            addNum('l', row.l);

            addNum('fp', row.fp);
            addNum('r', row.r);
            addNum('hr', row.hr);
            addNum('rbi', row.rbi);
            addNum('sb', row.sb);
            addNum('cs', row.cs);
            addNum('gidp', row.gidp);
            addNum('app', row.app);
            addNum('gs', row.gs);
            addNum('rapp', row.rapp);
            addNum('pc', row.pc);
            addNum('sv', row.sv);
            addNum('hld', row.hld);
            addNum('rw', row.rw);
            addNum('rl', row.rl);
            addNum('ra', row.ra);
            addNum('hr_p', row.hr);
            addNum('bb_p', row.bb);
            addNum('ibb', row.ibb);
            addNum('hbp_p', row.hbp);
            addNum('qs', row.qs);
            addNum('cg', row.cg);
            addNum('sho', row.sho);
            addNum('pg', row.pg);
            addNum('nh', row.nh);

            const outsRaw = row.out ?? row.outs;
            if (outsRaw !== undefined && outsRaw !== null && outsRaw !== '') {
                addNum('outs', outsRaw);
            } else {
                const parsedOuts = parseBaseballIpToOuts(row.ip);
                if (Number.isFinite(parsedOuts)) sums.outs += parsedOuts;
            }
        });

        const ip = sums.outs / 3;

        const ratioValue = (numerator, denominator) => {
            if (denominator > 0) return numerator / denominator;
            return numerator > 0 ? 'INF' : 0;
        };

        const resolveValue = (key) => {
            switch (key) {
                case 'avg': return ratioValue(sums.h, sums.ab);
                case 'obp': {
                    const den = sums.ab + sums.bb + sums.hbp + sums.sf;
                    return ratioValue(sums.h + sums.bb + sums.hbp, den);
                }
                case 'slg': return ratioValue(sums.tb, sums.ab);
                case 'ops': {
                    const den = sums.ab + sums.bb + sums.hbp + sums.sf;
                    const obp = ratioValue(sums.h + sums.bb + sums.hbp, den);
                    const slg = ratioValue(sums.tb, sums.ab);
                    if (obp === 'INF' || slg === 'INF') return 'INF';
                    return obp + slg;
                }
                case 'era': return ratioValue(9 * sums.er, ip);
                case 'whip': return ratioValue(sums.bb_p + sums.h, ip);
                case 'k/9': return ratioValue(9 * sums.k, ip);
                case 'bb/9': return ratioValue(9 * sums.bb_p, ip);
                case 'h/9': return ratioValue(9 * sums.h, ip);
                case 'k/bb':
                    if (sums.bb_p === 0) return sums.k > 0 ? 'INF' : 0;
                    return sums.k / sums.bb_p;
                case 'obpa': return ratioValue(sums.h + sums.bb_p + sums.hbp_p, sums.tbf);
                case 'win%': return ratioValue(sums.w, sums.w + sums.l);
                case 'sv+hld': return sums.sv + sums.hld;
                case 'ip': return sums.outs;
                case 'out': return sums.outs;
                case 'outs': return sums.outs;
                default: {
                    const raw = Number(
                        key === 'hr' ? sums.hr :
                            key === 'bb' ? sums.bb :
                                key === 'hbp' ? sums.hbp :
                                    key === 'r' ? sums.r :
                                        key === 'rbi' ? sums.rbi :
                                            key === 'sb' ? sums.sb :
                                                key === 'cs' ? sums.cs :
                                                    key === 'gidp' ? sums.gidp :
                                                        key === 'gp' ? sums.gp :
                                                            key === 'pa' ? sums.pa :
                                                                key === '1b' ? sums['1b'] :
                                                                    key === '2b' ? sums['2b'] :
                                                                        key === '3b' ? sums['3b'] :
                                                                            key === 'xbh' ? sums.xbh :
                                                                                key === 'sh' ? sums.sh :
                                                                                    key === 'cyc' ? sums.cyc :
                                                                                        key === 'ab' ? sums.ab :
                                                                                            key === 'app' ? sums.app :
                                                                                                key === 'gs' ? sums.gs :
                                                                                                    key === 'rapp' ? sums.rapp :
                                                                                                        key === 'pc' ? sums.pc :
                                                                                                            key === 'w' ? sums.w :
                                                                                                                key === 'l' ? sums.l :
                                                                                                                    key === 'sv' ? sums.sv :
                                                                                                                        key === 'hld' ? sums.hld :
                                                                                                                            key === 'rw' ? sums.rw :
                                                                                                                                key === 'rl' ? sums.rl :
                                                                                                                                    key === 'ra' ? sums.ra :
                                                                                                                                        key === 'er' ? sums.er :
                                                                                                                                            key === 'ibb' ? sums.ibb :
                                                                                                                                                key === 'qs' ? sums.qs :
                                                                                                                                                    key === 'cg' ? sums.cg :
                                                                                                                                                        key === 'sho' ? sums.sho :
                                                                                                                                                            key === 'pg' ? sums.pg :
                                                                                                                                                                key === 'nh' ? sums.nh :
                                                                                                                                                                    key === 'fp' ? sums.fp :
                                                                                                                                                                        (sums[key] || 0)
                    );
                    return Number.isFinite(raw) ? raw : 0;
                }
            }
        };

        return (categories || []).map((cat) => {
            const abbr = parseStatKey(cat);
            const key = abbr.toLowerCase();
            const computed = resolveValue(key);

            return {
                abbr,
                value: formatCategoryTotal(abbr, computed)
            };
        });
    };

    const batterCategoryTotals = computeCategoryTotals(rosterData.batters, displayBatterCats);
    const pitcherCategoryTotals = computeCategoryTotals(rosterData.pitchers, displayPitcherCats);

    // Trade helper functions
    const getMyPlayers = () => ownerships.filter(o => o.manager_id === myManagerId && o.status?.toLowerCase() === 'on team');
    const getTheirPlayers = () => ownerships.filter(o => o.manager_id === tradeTargetManagerId && o.status?.toLowerCase() === 'on team');

    const filterPositions = (player) => {
        const meta = playerMetaMap[player.player_id] || {};
        let positionList = player.position_list || meta.position_list;

        if (!positionList) {
            const playerType = (player.batter_or_pitcher || meta.batter_or_pitcher || '').toLowerCase();
            if (playerType === 'batter') positionList = 'Util';
            else if (playerType === 'pitcher') positionList = 'P';
            else positionList = player.position || 'NA';
        }

        const positions = positionList.split(',').map(p => p.trim());
        const validPositions = positions.filter(pos => leagueSettings.roster_positions && leagueSettings.roster_positions[pos] > 0);
        return validPositions.filter((p) => p !== 'NA').join(', ') || '—'; // 守位字串裡不放「NA」（那是二軍格的名稱）；沒有任何可放的守位就顯示「—」
    };

    // Trade Validation - matches players page logic
    const validateTradeRoster = (currentRoster, losingPlayerIds, gainingPlayerIds, settings, gainingRoster) => {
        if (!settings || !settings.roster_positions) return [];

        // 1. Calculate future roster
        const losingSet = new Set(losingPlayerIds);
        const futureRoster = currentRoster.filter(p => !losingSet.has(p.player_id));

        // Get gaining players from the other roster
        const gainingPlayers = gainingRoster ? gainingRoster.filter(p => gainingPlayerIds.includes(p.player_id)) : [];

        // Add gaining players to future roster. Assume they go to BN (Active).
        const futureRosterWithIncoming = [
            ...futureRoster,
            ...gainingPlayers.map(p => ({ ...p, position: 'BN', identity: p.identity || 'local' }))
        ];

        // 2. Counts
        const rosterConfig = settings.roster_positions || {};
        const totalLimit = Object.values(rosterConfig).reduce((sum, count) => sum + count, 0);

        const foreigners = futureRosterWithIncoming.filter(p => p.identity?.toLowerCase() === 'foreigner');
        const foreignerCount = foreigners.length;
        const foreignerLimit = parseInt(settings.foreigner_on_team_limit) || 999;

        // Active Counts (Exclude NA and Minor)
        const activePlayers = futureRosterWithIncoming.filter(p => {
            const pos = (p.position || '').toUpperCase();
            return !['NA', 'MINOR', 'MN', 'DL', 'IL'].includes(pos);
        });
        const activeCount = activePlayers.length;

        // Calculate Active Limit (Sum of all slots except NA/Minor/DL/IL)
        const activeLimit = Object.entries(rosterConfig)
            .filter(([key]) => {
                const k = key.toUpperCase();
                return !['MINOR', 'NA', 'MN', 'DL', 'IL'].includes(k);
            })
            .reduce((sum, [_, count]) => sum + count, 0);

        const activeForeigners = activePlayers.filter(p => p.identity?.toLowerCase() === 'foreigner');
        const activeForeignerCount = activeForeigners.length;
        const activeForeignerLimit = parseInt(settings.foreigner_active_limit) || 999;

        // 3. Check violations
        const violations = [];
        if (futureRosterWithIncoming.length > totalLimit) violations.push(`Total Players: ${futureRosterWithIncoming.length}/${totalLimit}`);
        if (activeCount > activeLimit) violations.push(`Active Players: ${activeCount}/${activeLimit}`);
        if (foreignerCount > foreignerLimit) violations.push(`Foreign Players: ${foreignerCount}/${foreignerLimit}`);
        if (activeForeignerCount > activeForeignerLimit) violations.push(`Active Foreigners: ${activeForeignerCount}/${activeForeignerLimit}`);

        return violations;
    };

    const handleOpenTrade = (player, ownerManagerId) => {
        setTradeTargetManagerId(ownerManagerId);
        setSelectedMyPlayers([]);
        setSelectedTheirPlayers([player.player_id]);
        setShowTradeModal(true);
    };

    const handleSubmitTrade = async () => {
        setTradeLoading(true);
        if (!selectedMyPlayers.length || !selectedTheirPlayers.length) {
            setTradeErrorMessage({ title: 'Validation Error', description: 'Both sides must select at least one player.' });
            setShowTradeErrorNotification(true);
            setTimeout(() => setShowTradeErrorNotification(false), 4000);
            setTradeLoading(false);
            return;
        }
        // Final roster validation before submit
        const myViolations = validateTradeRoster(tradeMyRoster, selectedMyPlayers, selectedTheirPlayers, leagueSettings, tradeTheirRoster);
        const theirViolations = validateTradeRoster(tradeTheirRoster, selectedTheirPlayers, selectedMyPlayers, leagueSettings, tradeMyRoster);
        if (myViolations.length > 0 || theirViolations.length > 0) {
            const allViolations = [...myViolations.map(v => `You: ${v}`), ...theirViolations.map(v => `Opponent: ${v}`)];
            setTradeErrorMessage({ title: 'Roster Violation', description: allViolations.join('; ') });
            setShowTradeErrorNotification(true);
            setTimeout(() => setShowTradeErrorNotification(false), 4000);
            setTradeLoading(false);
            return;
        }
        try {
            const res = await fetch('/api/trade/pending', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    league_id: leagueId,
                    initiator_manager_id: myManagerId,
                    recipient_manager_id: tradeTargetManagerId,
                    initiator_player_ids: selectedMyPlayers,
                    recipient_player_ids: selectedTheirPlayers
                })
            });
            const data = await res.json();
            if (data.success) {
                setTradeSuccessMessage({ title: 'Trade Proposal Sent!', description: 'Your trade request has been submitted.' });
                setShowTradeSuccessNotification(true);
                setShowTradeModal(false);
                setTimeout(() => setShowTradeSuccessNotification(false), 4000);
            } else {
                setTradeErrorMessage({ title: 'Trade Failed', description: data.error || 'Failed to submit trade.' });
                setShowTradeErrorNotification(true);
                setTimeout(() => setShowTradeErrorNotification(false), 4000);
            }
        } catch (err) {
            setTradeErrorMessage({ title: 'Trade Failed', description: 'Please try again later' });
            setShowTradeErrorNotification(true);
            setTimeout(() => setShowTradeErrorNotification(false), 4000);
        } finally {
            setTradeLoading(false);
        }
    };

    const renderTradeModal = () => {
        if (!showTradeModal) return null;
        // Use roster data instead of ownerships to get full player info
        const myPlayers = tradeMyRoster.filter(p => !['IL', 'NA', 'MN'].includes(p.position));
        const theirPlayers = tradeTheirRoster.filter(p => !['IL', 'NA', 'MN'].includes(p.position));
        const myNick = members.find(m => m.manager_id === myManagerId)?.nickname || 'You';
        const theirNick = members.find(m => m.manager_id === tradeTargetManagerId)?.nickname || '對手';
        // Validate before submit - pass gaining roster for player info lookup
        const myViolations = validateTradeRoster(tradeMyRoster, selectedMyPlayers, selectedTheirPlayers, leagueSettings, tradeTheirRoster);
        const theirViolations = validateTradeRoster(tradeTheirRoster, selectedTheirPlayers, selectedMyPlayers, leagueSettings, tradeMyRoster);
        const isValid = myViolations.length === 0 && theirViolations.length === 0 && selectedMyPlayers.length > 0 && selectedTheirPlayers.length > 0;

        return (
          <TradeProposalDialog
            leagueId={leagueId}
            isOpen
            onClose={() => setShowTradeModal(false)}
            loadingRosters={isFetchingTradeData}
            myNick={myNick}
            theirNick={theirNick}
            myPlayers={myPlayers}
            theirPlayers={theirPlayers}
            selectedMyIds={selectedMyPlayers}
            selectedTheirIds={selectedTheirPlayers}
            onToggleMy={(id, checked) => setSelectedMyPlayers((val) => checked ? [...val, id] : val.filter((x) => x !== id))}
            onToggleTheir={(id, checked) => setSelectedTheirPlayers((val) => checked ? [...val, id] : val.filter((x) => x !== id))}
            myViolations={myViolations}
            theirViolations={theirViolations}
            isValid={isValid}
            submitting={tradeLoading}
            onSubmit={handleSubmitTrade}
          />
        );
      };

    // 沒放球員的先發格要顯示 Empty（跟 /roster 頁一樣）
    const ACTIVE_SLOT_ORDER = ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util', 'SP', 'RP', 'P'];
    const SLOT_SORT = [...ACTIVE_SLOT_ORDER, 'BN', 'IL', 'NA'];
    const withEmptySlots = (players, groupSlots) => {
        const config = normalizeRosterPositions(leagueSettings?.roster_positions) || {};
        const result = [...players];
        groupSlots.forEach((pos) => {
            const limit = parseInt(config[pos], 10) || 0;
            const have = players.filter((x) => x.position === pos).length;
            for (let i = have; i < limit; i++) {
                result.push({ id: `empty-${pos}-${i}`, player_id: 'empty', position: pos, name: 'Empty', isEmpty: true });
            }
        });
        const rank = (x) => { const i = SLOT_SORT.indexOf(x.position); return i === -1 ? 99 : i; };
        return result.sort((a, b) => rank(a) - rank(b));
    };

    const renderPlayerRow = (p) => {
        const isEmpty = !p.player_id || p.player_id === 'empty';
        const name = p.name || (isEmpty ? 'Empty' : 'Unknown');
        const teamAbbr = toAbbr(p.team);
        const isPitcher = p.batter_or_pitcher === 'pitcher' || ['SP', 'RP', 'P'].includes(p.position);
        const positionEligibility = filterPositions(p);
        const statCats = isPitcher ? pitcherStatCategories : batterStatCategories;

        // Game info — vivid inline display
        let gameInfoEl = null;
        let startingBadge = null;
        const statBadges = [];

        // Status badges (Foreigner, NA, NR, DR)
        if (!isEmpty && p.player_id) {
            if (p.identity && p.identity.toLowerCase() === 'foreigner') {
                statBadges.push(
                    <span key="f" title="Foreign Player" className="w-5 h-5 flex items-center justify-center rounded-full bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">F</span>
                );
            }

            const status = (p.real_life_status || '').toUpperCase();
            if (status.includes('MN') || status.includes('MINOR') || status === 'NA') {
                statBadges.push(
                    <span key="na" className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-yellow-500/20 text-yellow-700 dark:text-yellow-300 border border-yellow-500/30">NA</span>
                );
            }
            if (status.includes('DEREGISTERED') || status === 'DR' || status === 'D') {
                statBadges.push(
                    <span key="dr" className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/30">DR</span>
                );
            }
            if (status.includes('UNREGISTERED') || status === 'NR') {
                statBadges.push(
                    <span key="nr" className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/30">NR</span>
                );
            }
        }

        if (!isEmpty && p.player_id) {
            const playerType = (p.batter_or_pitcher || '').toLowerCase();
            const pid = String(p.player_id);

            if (playerType === 'batter' && startingStatus.lineupTeams.has(p.team)) {
                const battingNo = startingStatus.lineupByPlayerId[pid];
                if (battingNo) {
                    startingBadge = <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-600 text-white">{battingNo}</span>;
                } else {
                    startingBadge = <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white">X</span>;
                }
            }

            if (playerType === 'pitcher' && startingStatus.pitcherPlayerIds.has(pid)) {
                startingBadge = <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-600 text-white">V</span>;
            }
        }
        if (!isEmpty && p.game_info) {
            if (p.game_info.is_postponed) {
                gameInfoEl = <span className="text-[11px] text-red-600 dark:text-red-400 font-bold flex-shrink-0 ml-1">PPD</span>;
            } else if (p.game_info.away_team_score != null && p.game_info.home_team_score != null) {
                const myScore = p.game_info.is_home ? p.game_info.home_team_score : p.game_info.away_team_score;
                const oppScore = p.game_info.is_home ? p.game_info.away_team_score : p.game_info.home_team_score;
                const result = myScore > oppScore ? 'W' : myScore < oppScore ? 'L' : 'T';
                const resultColor = result === 'W' ? 'text-green-600 dark:text-green-400' : result === 'L' ? 'text-red-600 dark:text-red-400' : 'text-cyan-700 dark:text-cyan-300';
                const vsAt = p.game_info.is_home ? 'vs' : '@';
                const opp = p.game_info.opponent || '';
                gameInfoEl = (
                    <span className="flex items-center gap-1 flex-shrink-0 ml-1 font-mono text-[11px]">
                        <span className={`font-bold ${resultColor}`}>{myScore}:{oppScore} {result}</span>
                        <span className="text-cyan-600 dark:text-cyan-400">{vsAt}</span>
                        <span className="text-cyan-600 dark:text-cyan-400 font-bold">{opp}</span>
                    </span>
                );
            } else {
                const timeStr = formatTime(p.game_info.time);
                const vsAt = p.game_info.is_home ? 'vs' : '@';
                const opp = p.game_info.opponent || '';

                // Check if game date differs from selected date (cross-day game)
                let datePrefix = '';
                if (p.game_info.time) {
                    try {
                        const gameDate = new Date(p.game_info.time);
                        const gameDateStr = gameDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }); // YYYY-MM-DD format
                        if (gameDateStr !== selectedDate) {
                            const month = gameDate.getMonth() + 1;
                            const day = gameDate.getDate();
                            datePrefix = `${month}/${day} `;
                        }
                    } catch (e) {
                        // Ignore date parsing errors
                    }
                }

                gameInfoEl = (
                    <span className="flex items-center gap-1 flex-shrink-0 ml-1 text-cyan-600 dark:text-cyan-400 font-mono text-[11px]">
                        {datePrefix && <span>{datePrefix}</span>}
                        <span className="font-bold">{timeStr}</span>
                        <span>{vsAt}</span>
                        <span className="font-bold">{opp}</span>
                    </span>
                );
            }
        } else if (!isEmpty && !p.game_info) {
            gameInfoEl = <span className="text-[10px] text-slate-500 dark:text-slate-400 flex-shrink-0 ml-1">無賽事</span>;
        }

        // Stats — horizontal scroll, vertical chip layout
        const displayCats = isPitcher ? displayPitcherCats : displayBatterCats;

        const statsRow = !isEmpty && displayCats.length > 0 ? (
            <div className="overflow-x-auto mt-1.5 pb-0.5" style={{ scrollbarWidth: 'thin', scrollbarColor: 'var(--sb-thumb) transparent' }}>
                <div className="flex items-stretch gap-1.5 flex-nowrap min-w-max">
                    {(!((isPitcher ? pitcherStats : batterStats)[String(p.player_id)] || (isPitcher ? pitcherStats : batterStats)[p.name]) && (dnpIds.has(String(p.player_id)) || minorIds.has(String(p.player_id)))) ? (
                        <div data-testid={dnpIds.has(String(p.player_id)) ? 'dnp-cell' : 'minor-cell'} className="flex items-center rounded-md bg-slate-100 dark:bg-slate-900/60 px-3 py-1.5 text-xs font-bold text-slate-500">{dnpIds.has(String(p.player_id)) ? '未上場' : '二軍'}</div>
                    ) : displayCats.map((cat) => {
                        const abbr = parseStatKey(cat);
                        const val = getStatValue(p, cat);
                        const isZeroOrDash = val === '-' || val === 0 || val === '0';
                        const isFp = abbr === 'FP';
                        const isForced = !statCats.includes(cat);
                        return (
                            <div key={abbr} className="flex min-w-[2.4rem] flex-shrink-0 flex-col items-center rounded-md bg-slate-100 dark:bg-slate-900/60 px-1.5 py-1">
                                <span className={`text-[9px] font-semibold leading-none tracking-wide ${isFp ? 'text-amber-700 dark:text-amber-300' : isForced ? 'text-slate-400 dark:text-slate-600' : 'text-slate-500'}`}>{abbr}</span>
                                <span className={`text-xs font-mono font-bold leading-tight mt-0.5 ${isFp ? 'text-amber-700 dark:text-amber-300' : isForced ? 'text-slate-500' : (isZeroOrDash ? 'text-slate-400 dark:text-slate-600' : 'text-cyan-800 dark:text-cyan-200')}`}>{val}</span>
                            </div>
                        );
                    })}
                </div>
            </div>
        ) : null;

        const slot = p.position;
        const slotTone = isEmpty
            ? 'border-dashed border-slate-300 dark:border-slate-700 bg-transparent text-slate-500'
            : slot === 'BN' ? 'border-slate-300 dark:border-slate-600 bg-slate-200 dark:bg-slate-700/60 text-slate-700 dark:text-slate-300'
            : slot === 'NA' ? 'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300'
            : slot === 'IL' ? 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300'
            : 'border-cyan-500/30 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300';

        const slotEl = (
            <span className={`flex h-8 w-11 flex-shrink-0 items-center justify-center rounded-lg border text-xs font-black ${slotTone} ${isEmpty ? '' : 'mt-1'}`}>
                {p.position}
            </span>
        );

        return (
            <div
                key={p.id || `empty-${p.position}-${Math.random()}`}
                className={`rounded-xl border px-3 py-2.5 transition-colors ${isEmpty ? 'flex items-center gap-3 border-dashed border-slate-200 dark:border-white/10' : 'flex flex-col border-slate-200 dark:border-white/5 bg-slate-50 dark:bg-slate-800/30 hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}
            >
                {isEmpty ? (
                    <>
                        {slotEl}
                        <span className="text-sm font-bold italic text-slate-500">Empty</span>
                    </>
                ) : (
                    <>
                        {/* 上面一排：守位格、球員圖標、姓名／球隊／標籤／可守位置／賽事；數據列在下面，從守位格下方起整排橫跨整張卡片 */}
                        <div className="flex items-start gap-3">
                        {slotEl}
                        <PlayerAvatar player={p} />

                        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                            {/* 第一行：姓名、球隊、狀態標籤、先發標示 */}
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <span
                                    className="cursor-pointer text-sm font-bold text-slate-900 dark:text-slate-100 transition-colors hover:text-cyan-700 dark:hover:text-cyan-300"
                                    onClick={() => setSelectedPlayerModal(p)}
                                >
                                    {name}
                                </span>
                                {p.team && (
                                    <span className={`${getTeamColor(p.team)} text-[11px] font-bold flex-shrink-0`}>{teamAbbr}</span>
                                )}
                                {statBadges}
                                {startingBadge}
                            </div>

                            {/* 第二行：可守位置、比賽資訊 */}
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5">
                                <span className="text-[11px] text-slate-500">{positionEligibility}</span>
                                {gameInfoEl}
                            </div>

                        </div>
                        </div>

                        {/* 第二排：數據（可橫向捲動），從守位格下方起橫跨整張卡片 */}
                        {statsLoading ? (
                            <StatSkeleton count={6} className="mt-1.5" />
                        ) : statsRow}
                    </>
                )}
            </div>
        );
    };

    const displayBatters = withEmptySlots(rosterData.batters, ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util']);
    const displayPitchers = withEmptySlots(rosterData.pitchers, ['SP', 'RP', 'P']);

    return (
        <div className="rounded-2xl border border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xl w-full relative">
            <h3 className="text-lg font-black text-slate-900 dark:text-white mb-4 tracking-wide flex items-center gap-2">
                <span className="w-1.5 h-5 bg-cyan-500 rounded-full"></span>
                玩家每日陣容
            </h3>

            {/* Controls — Date + Manager on same row */}
            <div className="flex items-center gap-2 mb-6">
                {/* Date Selector */}
                <div className="flex items-center gap-1 bg-slate-50 dark:bg-slate-800/80 rounded-xl p-1 border border-slate-200 dark:border-white/10 flex-shrink-0" ref={dateControlRef}>
                    <button onClick={() => handleDateChange(-1)} disabled={!canGoPrev} className={`p-1.5 rounded transition-colors ${canGoPrev ? 'hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300' : 'text-slate-700 cursor-not-allowed'}`}>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                    </button>

                    <div className="relative flex justify-center">
                        <button
                            onClick={() => {
                                if (!showDatePicker) {
                                    let initDate = new Date();
                                    if (selectedDate) {
                                        const [y, m, d] = selectedDate.split('-').map(Number);
                                        initDate = new Date(y, m - 1, d);
                                    }
                                    setViewDate(initDate);
                                    if (dateControlRef.current) {
                                        const rect = dateControlRef.current.getBoundingClientRect();
                                        let top = rect.bottom + 8;
                                        let left = rect.left;
                                        if (left + 280 > window.innerWidth) left = window.innerWidth - 290;
                                        if (left < 10) left = 10;
                                        if (top + 320 > window.innerHeight) top = rect.top - 328;
                                        setPickerPosition({ top, left });
                                    }
                                }
                                setShowDatePicker(!showDatePicker);
                            }}
                            className="flex items-center gap-1.5 px-2 py-1 hover:bg-slate-100 dark:hover:bg-white/5 rounded transition-colors"
                        >
                            <svg className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                            <span className="text-sm font-bold text-slate-900 dark:text-white font-mono">{formatDate(selectedDate)}</span>
                        </button>

                        {/* Calendar — rendered via portal to escape stacking context */}
                        {showDatePicker && createPortal(
                            <div className="fixed inset-0 z-[890]" onClick={() => setShowDatePicker(false)}>
                                <div className="fixed bg-white dark:bg-slate-900 border border-cyan-500/40 rounded-xl shadow-2xl p-4 w-[280px] max-w-[90vw] z-[900]" style={{ top: pickerPosition.top, left: pickerPosition.left }} onClick={(e) => e.stopPropagation()}>
                                    <div className="flex justify-between items-center mb-4">
                                        <button onClick={(e) => { e.stopPropagation(); const nd = new Date(viewDate); nd.setMonth(nd.getMonth() - 1); setViewDate(nd); }} className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-cyan-700 dark:text-cyan-300">
                                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                                        </button>
                                        <span className="text-slate-900 dark:text-white font-bold text-sm">{viewDate.toLocaleString('zh-TW', { year: 'numeric', month: 'long' })}</span>
                                        <button onClick={(e) => { e.stopPropagation(); const nd = new Date(viewDate); nd.setMonth(nd.getMonth() + 1); setViewDate(nd); }} className="p-1 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-cyan-700 dark:text-cyan-300">
                                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                        </button>
                                    </div>
                                    <div className="grid grid-cols-7 mb-2">
                                        {['日', '一', '二', '三', '四', '五', '六'].map(d => (
                                            <div key={d} className="text-center text-xs font-bold text-slate-500">{d}</div>
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-7 gap-1">
                                        {Array.from({ length: new Date(viewDate.getFullYear(), viewDate.getMonth(), 1).getDay() }).map((_, i) => <div key={`e-${i}`} />)}
                                        {Array.from({ length: new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate() }).map((_, i) => {
                                            const day = i + 1;
                                            const dateStr = `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                                            const isAvailable = availableDates.includes(dateStr);
                                            const isSelected = selectedDate === dateStr;
                                            const todayStr = new Date(new Date().getTime() + 8 * 3600000).toISOString().split('T')[0];
                                            const isToday = dateStr === todayStr;
                                            return (
                                                <button key={dateStr}
                                                    onClick={(e) => { e.stopPropagation(); if (isAvailable) { setSelectedDate(dateStr); setShowDatePicker(false); } }}
                                                    disabled={!isAvailable}
                                                    className={`h-8 w-8 rounded-full flex items-center justify-center text-xs font-bold transition-all
                                                        ${isSelected ? 'bg-cyan-500 text-slate-950 shadow-lg scale-110' : ''}
                                                        ${!isSelected && isToday && isAvailable ? 'border border-green-500 text-green-600 dark:text-green-400' : ''}
                                                        ${!isSelected && !isToday && isAvailable ? 'text-slate-700 dark:text-slate-300 hover:bg-cyan-500/20 hover:text-slate-900 dark:hover:text-white' : ''}
                                                        ${!isAvailable ? 'text-slate-700 cursor-not-allowed opacity-40' : ''}
                                                    `}>{day}</button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>,
                            document.body
                        )}
                    </div>

                    <button onClick={() => handleDateChange(1)} disabled={!canGoNext} className={`p-1.5 rounded transition-colors ${canGoNext ? 'hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300' : 'text-slate-700 cursor-not-allowed'}`}>
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                    </button>
                </div>

                {/* Manager Selector */}
                <Dropdown
                    className="w-44 shrink min-w-0 sm:w-60"
                    value={selectedManagerId}
                    onChange={setSelectedManagerId}
                    placeholder="選擇玩家…"
                    ariaLabel="選擇玩家"
                    options={(members || []).map(m => ({ value: m.manager_id, label: m.nickname }))}
                />
            </div>

            {/* Content */}
            {!selectedManagerId ? (
                <div className="h-48 flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 dark:border-white/10 text-center">
                    <span className="text-2xl">👥</span>
                    <span className="text-slate-500 dark:text-slate-400 text-sm">選擇一位玩家，查看他當天的陣容</span>
                </div>
            ) : loading ? (
                <div className="h-64 flex items-center justify-center">
                    <div className="w-8 h-8 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
                </div>
            ) : (
                <div className="space-y-6 max-h-[640px] overflow-y-auto pr-1 custom-scrollbar">
                    {/* Batters */}
                    <div>
                        <h4 className="text-sm font-black text-slate-700 dark:text-slate-300 tracking-wide mb-2 border-b border-slate-200 dark:border-white/10 pb-1.5 flex justify-between items-end">
                            <span>打者</span>
                            <span className="text-[11px] font-medium text-slate-500">{rosterData.batters.length} 人</span>
                        </h4>
                        <TotalsPanel kind="batter" title="打者" count={rosterData.batters.length} items={batterCategoryTotals} />
                        <div className="flex flex-col gap-1.5">
                            {displayBatters.length === 0 ? (
                                <div className="text-slate-400 dark:text-slate-600 text-xs italic py-2">沒有打者</div>
                            ) : displayBatters.map(renderPlayerRow)}
                        </div>
                    </div>

                    {/* Pitchers */}
                    <div>
                        <h4 className="text-sm font-black text-slate-700 dark:text-slate-300 tracking-wide mb-2 border-b border-slate-200 dark:border-white/10 pb-1.5 flex justify-between items-end">
                            <span>投手</span>
                            <span className="text-[11px] font-medium text-slate-500">{rosterData.pitchers.length} 人</span>
                        </h4>
                        <TotalsPanel kind="pitcher" title="投手" count={rosterData.pitchers.length} items={pitcherCategoryTotals} />
                        <div className="flex flex-col gap-1.5">
                            {displayPitchers.length === 0 ? (
                                <div className="text-slate-400 dark:text-slate-600 text-xs italic py-2">沒有投手</div>
                            ) : displayPitchers.map(renderPlayerRow)}
                        </div>
                    </div>
                </div>
            )}

            <PlayerDetailModal
                isOpen={!!selectedPlayerModal}
                onClose={() => setSelectedPlayerModal(null)}
                player={selectedPlayerModal}
                leagueId={leagueId}
                myManagerId={myManagerId}
                isPlayerLocked={selectedPlayerModal && isPlayerLocked ? isPlayerLocked(selectedPlayerModal) : false}
                ownership={selectedPlayerModal ? ownerships.find(o => o.player_id === selectedPlayerModal.player_id) : null}
                leagueStatus={leagueStatus}
                tradeEndDate={tradeEndDate}
                seasonYear={seasonYear}
                statusDate={selectedDate}
                isDropLockedByGameStart={selectedPlayerModal ? isDropLockedByGameStart(selectedPlayerModal) : false}
                onAdd={onAdd}
                onDrop={onDrop}
                onTrade={onTrade || handleOpenTrade}
                isWatched={selectedPlayerModal ? watchedPlayerIds.has(selectedPlayerModal.player_id) : false}
                onToggleWatch={handleToggleWatch}
            />

            {renderTradeModal()}

            {/* Trade Success Notification */}
            {showTradeSuccessNotification && (
                <div className="fixed bottom-4 right-4 z-[2000] bg-green-600 text-white px-6 py-4 rounded-xl shadow-2xl border border-green-400/30 animate-slideIn">
                    <div className="flex items-center gap-3">
                        <span className="text-2xl">✓</span>
                        <div>
                            <div className="font-bold">{tradeSuccessMessage.title}</div>
                            <div className="text-sm text-green-800 dark:text-green-100">{tradeSuccessMessage.description}</div>
                        </div>
                    </div>
                </div>
            )}

            {/* Trade Error Notification */}
            {showTradeErrorNotification && (
                <div className="fixed bottom-4 right-4 z-[2000] bg-red-600 text-white px-6 py-4 rounded-xl shadow-2xl border border-red-400/30 animate-slideIn">
                    <div className="flex items-center gap-3">
                        <span className="text-2xl">✕</span>
                        <div>
                            <div className="font-bold">{tradeErrorMessage.title}</div>
                            <div className="text-sm text-red-800 dark:text-red-100">{tradeErrorMessage.description}</div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
