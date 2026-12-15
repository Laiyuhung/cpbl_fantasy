'use client';

import { isYes } from '@/lib/shared/leagueSettings';
import Dropdown from '@/components/Dropdown'
import StatSkeleton from '@/components/StatSkeleton';
import { getNaLimit } from '@/lib/shared/rosterSlots';
import SlotPickerModal from './SlotPickerModal';
import React, { useEffect, useState, useRef } from 'react';
import { useParams } from 'next/navigation';
import LegendModal from '../../../../components/LegendModal';
import MoveModal from './MoveModal';
import NoticeToast from '@/components/NoticeToast';
import MyTradesModal from '../../../../components/MyTradesModal';
import WaiverModal from '../../../../components/WaiverModal';
import PlayerDetailModal from '../../../../components/PlayerDetailModal';
import { getRosterBootstrap } from '@/lib/client/rosterBootstrapClient';
import { formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';
import PageLoader from '@/components/PageLoader';
import PlayerAvatar from '@/components/PlayerAvatar';
import useBoxPolling from '@/hooks/useBoxPolling';
import BoxModeBar, { BoxToggleButton } from '@/components/BoxModeBar';
import { applyBoxToMatchups, buildTodayDelta } from '@/lib/shared/matchupBoxDelta';
import { STATUS_LABELS } from '@/components/leagueForm/labels';
import { isTradeDeadlinePassed as isDeadlinePassed } from '@/lib/shared/tradeDeadline';
import { errMsg } from '@/lib/client/clientError'
import { isForeigner } from '@/lib/shared/playerStatus'

// 「每日數據」同一天同一聯盟只打一次：Today 區間的數據與「合計」用的是同一份資料，
// 兩個 effect 同時發出時共用同一個請求（原本會重複打 4 支 API）。
const dailyStatsInflight = new Map();
function fetchDailyStatsArrays(leagueId, date, source) {
    const key = `${leagueId}|${date}|${source || ''}`;
    if (dailyStatsInflight.has(key)) return dailyStatsInflight.get(key);
    const body = JSON.stringify({ date, league_id: leagueId, source: source || undefined });
    const post = (url) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then((r) => r.json());
    const promise = Promise.all([post('/api/playerStats/daily-batting'), post('/api/playerStats/daily-pitching')])
        .finally(() => dailyStatsInflight.delete(key));
    dailyStatsInflight.set(key, promise);
    return promise;
}

const WINDOW_LABELS = {
    'Today': '今天',
    'Yesterday': '昨天',
    'Last 7 Days': '近 7 天',
    'Last 14 Days': '近 14 天',
    'Last 30 Days': '近 30 天',
    '2027 Season': '2027 球季',
    '2027 Spring Training': '2027 春訓',
    '2026 Season': '2026 球季',
};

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

export default function RosterPage() {
    const params = useParams();
    const leagueId = params.leagueId;

    const [roster, setRoster] = useState([]);
    const [loading, setLoading] = useState(true); // Initial Load
    const [actionLoading, setActionLoading] = useState(false); // Action Load (Blur)
    const [error, setError] = useState('');
    const [notification, setNotification] = useState(null); // { type: 'success'|'error', message: '', details: [] }
    const [date, setDate] = useState('');

    // Date Selector State
    const [scheduleData, setScheduleData] = useState([]);
    const [selectedDate, setSelectedDate] = useState(null);
    const [availableDates, setAvailableDates] = useState([]);

    // Calendar Dropdown State
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [viewDate, setViewDate] = useState(new Date()); // Controls the month being viewed

    // Stats State
    const [timeWindow, setTimeWindow] = useState('Today');
    const [totalsLoading, setTotalsLoading] = useState(false); // 下方「打者／投手合計」讀取中：先顯示載入佔位，不要先閃 0
    const [isMobile, setIsMobile] = useState(false); // 手機版版面（< 640px）：NA／BN 與即時數據開關放在頁首卡片
    useEffect(() => {
        const mq = window.matchMedia('(max-width: 639px)');
        const on = () => setIsMobile(mq.matches);
        on();
        mq.addEventListener('change', on);
        return () => mq.removeEventListener('change', on);
    }, []);
    const [useBoxscore, setUseBoxscore] = useState(false); // 即時數據模式：今天的數據、合計、本週 IP 改用爬官網的 cpbl_game_boxscores 計算
    const { tick: boxTick, status: boxRtStatus, lastAt: boxLastAt, intervalSec: boxIntervalSec, phase: boxPhase } = useBoxPolling(useBoxscore); // 即時數據模式：依後台爬取頻率主動重抓（資料庫有新資料才重抓）
    const [weekMatchup, setWeekMatchup] = useState(undefined); // 頁首「本週對戰」：undefined 讀取中、null 無比賽、物件＝{ matchup, settings, week }
    const [weekTodayBox, setWeekTodayBox] = useState(null); // 即時數據模式：今天的先發／官網資料／已登錄成績（和對戰頁同一支 API）
    const [statsLoading, setStatsLoading] = useState(false); // 數據（換日期／區間後重新抓）讀取中：數據格先顯示載入佔位，不要先閃一排「-」
    const [dnpIds, setDnpIds] = useState(() => new Set()); // 球隊已登錄當天數據、但沒有上場的球員（只有「Today」時使用）
    const [minorIds, setMinorIds] = useState(() => new Set()); // 球隊已登錄當天數據、球員在二軍期間
    const [batterStats, setBatterStats] = useState({});
    const [pitcherStats, setPitcherStats] = useState({});
    const [dailyStatsForTotals, setDailyStatsForTotals] = useState({});
    const [batterStatCategories, setBatterStatCategories] = useState([]);
    const [pitcherStatCategories, setPitcherStatCategories] = useState([]);
    const [scoringType, setScoringType] = useState('');

    // Settings State
    const [rosterPositionsConfig, setRosterPositionsConfig] = useState({});
    const [foreignerActiveLimit, setForeignerActiveLimit] = useState(null);

    // Modals
    const [showInfoModal, setShowInfoModal] = useState(false);
    const [showLegendModal, setShowLegendModal] = useState(false);
    const [showWaiverModal, setShowWaiverModal] = useState(false);
    const [showMoveModal, setShowMoveModal] = useState(false);
    // 移動球員視窗固定顯示 2027 球季數據（不隨頁面上的數據區間變動）
    const [moveSeasonStats, setMoveSeasonStats] = useState(null);
    useEffect(() => {
        if (!showMoveModal || moveSeasonStats || !leagueId) return;
        let cancelled = false;
        const tw = encodeURIComponent('2027 Season');
        const lg = encodeURIComponent(leagueId);
        Promise.all([
            fetch(`/api/playerStats/batting-summary?time_window=${tw}&league_id=${lg}`, { cache: 'no-store' }).then(r => r.json()),
            fetch(`/api/playerStats/pitching-summary?time_window=${tw}&league_id=${lg}`, { cache: 'no-store' }).then(r => r.json()),
        ]).then(([b, p]) => {
            if (cancelled) return;
            const batter = {}; const pitcher = {};
            (b?.stats || []).forEach(s => { batter[s.player_id] = s; });
            (p?.stats || []).forEach(s => { pitcher[s.player_id] = s; });
            setMoveSeasonStats({ batter, pitcher });
        }).catch(err => console.error('Failed to fetch 2027 season stats:', err));
        return () => { cancelled = true; };
    }, [showMoveModal, moveSeasonStats, leagueId]);
    const [playerToMove, setPlayerToMove] = useState(null);
    const [slotPickerPos, setSlotPickerPos] = useState(null); // 點到 Empty 空格時，要挑人放進的位置
    const [selectedPlayerModal, setSelectedPlayerModal] = useState(null);

    // Trade State
    const [showMyTradesModal, setShowMyTradesModal] = useState(false);
    const [tradeEndDate, setTradeEndDate] = useState(null);
    const [myManagerId, setMyManagerId] = useState(null);
    const [seasonYear, setSeasonYear] = useState(new Date().getFullYear());
    const [pendingTradeCount, setPendingTradeCount] = useState(0);

    // Drop State
    const [showConfirmDrop, setShowConfirmDrop] = useState(false);
    const [playerToDrop, setPlayerToDrop] = useState(null);
    const [isDropping, setIsDropping] = useState(false);
    const [isAutoStarting, setIsAutoStarting] = useState(false);
    const [activeTradePlayerIds, setActiveTradePlayerIds] = useState(new Set());
    const [leagueStatus, setLeagueStatus] = useState('unknown');
    const [archived, setArchived] = useState(false); // 已封存的賽季：只保留最後一天的陣容
    const [bootstrapReady, setBootstrapReady] = useState(false);

    // Watch State
    const [watchedPlayerIds, setWatchedPlayerIds] = useState(new Set());

    // Eliminated State
    const [eliminated, setEliminated] = useState([]);
    const [lockEliminatedTeams, setLockEliminatedTeams] = useState('No');

    const isCurrentUserEliminated = () => {
        const lockEnabled = isYes(lockEliminatedTeams);
        const isEliminated = eliminated?.some(e => String(e.manager_id) === String(myManagerId));
        return lockEnabled && isEliminated;
    };

    // Weekly IP & Add Limit State
    const [weeklyIP, setWeeklyIP] = useState(null);
    const [weeklyWeek, setWeeklyWeek] = useState(undefined); // IP、Add 屬於哪一週：undefined 讀取中、null 今天不在任何一週、物件＝{ number, start, end }
    const [minIPRequired, setMinIPRequired] = useState(null);
    const [weeklyAddCount, setWeeklyAddCount] = useState(0);
    const [maxAcquisitions, setMaxAcquisitions] = useState(null);

    // Roster Percentage Map
    const [rosterPercentageMap, setRosterPercentageMap] = useState({});
    const [startingStatus, setStartingStatus] = useState({
        lineupByPlayerId: {},
        lineupTeams: new Set(),
        pitcherPlayerIds: new Set(),
    });
    const skipInitialRosterFetchRef = useRef(false);
    const skipInitialStartingStatusFetchRef = useRef(false);
    const skipInitialWeeklyIpFetchRef = useRef(false);
    // bootstrap 帶回來的數據是「今天」那個區間、當時選的日期；只有吻合才略過第一次抓取，其餘一律重抓
    const statsSeedRef = useRef(null);
    const statsReqRef = useRef(0);
    const skipInitialDailyTotalsFetchRef = useRef(false);
    const totalsReqRef = useRef(0); // 合計的請求編號：快速換日期時，只有最後一次請求能結束載入狀態
    const skipInitialRosterPercentageFetchRef = useRef(false);
    const skipInitialActiveTradesFetchRef = useRef(false);
    const skipInitialWatchedFetchRef = useRef(false);
    const skipInitialPendingTradeCountFetchRef = useRef(false);
    // Helpers
    const parseStatName = (stat) => {
        const matches = stat.match(/\(([^)]+)\)/g);
        return matches ? matches[matches.length - 1].replace(/[()]/g, '') : stat;
    };

    const getTeamAbbr = (team) => { /* ... same ... */
        switch (team) {
            case '統一獅': return 'UL';
            case '富邦悍將': return 'FG';
            case '樂天桃猿': return 'RM';
            case '中信兄弟': return 'B';
            case '味全龍': return 'W';
            case '台鋼雄鷹': return 'TSG';
            default: return team || 'FA';
        }
    };

    const getTeamColor = (team) => { /* ... same ... */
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

    // Fetchers
    const refreshRoster = async () => {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const managerId = cookie?.split('=')[1];
        if (!managerId || !selectedDate) return;

        // Note: We don't verify success here, handled in try/catch if needed, but simple fetch is fine
        try {
            const res = await fetch(`/api/league/${leagueId}/roster?manager_id=${managerId}&game_date=${selectedDate}`);
            const data = await res.json();
            if (data.success) {
                setRoster(data.roster || []);
                setDate(data.date || selectedDate);
            }
        } catch (e) { console.error(e); }
        // Turn off loaders
        setLoading(false);
        setActionLoading(false);
    };

    // Actions
    const handleSlotClick = (player) => {
        if (player.isEmpty) { setSlotPickerPos(player.position); return; } // 空格：挑一位球員放進來
        setPlayerToMove(player);
        setShowMoveModal(true);
    };

    const handleMovePlayer = async (targetPos, swapWithPlayerId, moverOverride) => {
        const mover = moverOverride || playerToMove;
        if (!mover) return;

        setShowMoveModal(false);
        setSlotPickerPos(null);
        setNotification(null); // Clear any existing notification
        setActionLoading(true); // Blur ON

        try {
            const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
            const managerId = cookie?.split('=')[1];
            if (!managerId) return;


            const res = await fetch(`/api/league/${leagueId}/roster/move`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    managerId,
                    playerId: mover.player_id,
                    currentPosition: mover.position,
                    targetPosition: targetPos,
                    swapWithPlayerId: swapWithPlayerId || null,
                    gameDate: selectedDate
                })
            });

            const data = await res.json();


            if (data.success) {
                // Construct Success Message
                const updates = data.updates || [];
                let msg = '陣容已更新';
                // 每位被移動的球員：名字、原本位置 → 新位置（刷新陣容之前，從目前的陣容找原本的位置）
                const moves = updates.map(u => {
                    const p = roster.find(rp => rp.player_id === u.player_id);
                    return { name: p ? p.name : '球員', from: p ? p.position : null, to: u.new_position };
                });
                if (moves.length === 1) msg = '已移動球員';
                else if (moves.length > 1) msg = '已交換球員';

                setNotification({ type: 'success', message: msg, moves });
                setTimeout(() => setNotification(null), 4500);

                await refreshRoster(); // Wait for refresh
            } else {
                console.error(data.error);
                setError(data.error || '移動失敗');
                setActionLoading(false);
                setPlayerToMove(null);
                setTimeout(() => setError(''), 3000);
            }

        } catch (err) {
            console.error(err);
            setActionLoading(false);
            setError('系統錯誤');
            setTimeout(() => setError(''), 3000);
        }
    };

    // Handle Drop Player
    const handleDropPlayer = (player) => {
        if (!myManagerId) return;
        // Check if locked in trade
        if (activeTradePlayerIds.has(player.player_id)) {
            setNotification({ type: 'error', message: '這位球員在進行中的交易裡，無法 Drop' });
            setTimeout(() => setNotification(null), 3000);
            return;
        }
        setPlayerToDrop(player);
        setShowConfirmDrop(true);
    };

    const confirmDropPlayer = async () => {
        if (!playerToDrop) return;
        setIsDropping(true);
        try {
            const res = await fetch(`/api/league/${leagueId}/ownership`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    player_id: playerToDrop.player_id,
                    manager_id: myManagerId
                })
            });
            const data = await res.json();
            if (data.success) {
                setNotification({
                    type: 'drop',
                    message: '已 Drop 球員',
                    moves: [{ name: playerToDrop.name, from: playerToDrop.position || null, to: 'DROP' }]
                });
                setTimeout(() => setNotification(null), 4500);
                await refreshRoster();
            } else {
                setNotification({ type: 'error', message: data.error || 'Drop 失敗' });
                setTimeout(() => setNotification(null), 3000);
            }
        } catch (e) {
            console.error(e);
            setNotification({ type: 'error', message: '系統錯誤' });
            setTimeout(() => setNotification(null), 3000);
        } finally {
            setIsDropping(false);
            setShowConfirmDrop(false);
            setPlayerToDrop(null);
        }
    };

    // Fetch bootstrap data (overview + settings) and initialize date/state
    useEffect(() => {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const id = cookie?.split('=')[1];
        if (id) setMyManagerId(id);

        const fetchBootstrap = async () => {
            try {
                const payload = await getRosterBootstrap(leagueId);
                setArchived(!!payload.archived);
                const overview = payload.overview || {};
                const settings = payload.settings || {};
                const initialSelectedDate = payload.initialSelectedDate || null;

                setDate(initialSelectedDate || getTodayTW());

                if (overview.schedule) {
                    setScheduleData(overview.schedule);

                    // Calculate all available dates from schedule
                    const dates = [];
                    overview.schedule.forEach((week) => {
                        const start = new Date(week.week_start);
                        const end = new Date(week.week_end);

                        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                            dates.push(new Date(d).toISOString().split('T')[0]);
                        }
                    });

                    setAvailableDates(dates);

                    if (initialSelectedDate && dates.includes(initialSelectedDate)) {
                        setSelectedDate(initialSelectedDate);
                    } else if (dates.length > 0) {
                        const todayStr = getTodayTW();
                        if (dates.includes(todayStr)) {
                            setSelectedDate(todayStr);
                        } else if (todayStr < dates[0]) {
                            setSelectedDate(dates[0]);
                        } else {
                            setSelectedDate(dates[dates.length - 1]);
                        }
                    }
                }

                if (overview.status) {
                    setLeagueStatus(overview.status);
                }

                if (overview.league?.trade_end_date) {
                    setTradeEndDate(overview.league.trade_end_date);
                }

                if (overview.league?.start_scoring_on) {
                    const parts = overview.league.start_scoring_on.split('.');
                    if (parts.length > 0) {
                        const parsedYear = parseInt(parts[0]);
                        if (!isNaN(parsedYear)) setSeasonYear(parsedYear);
                    }
                }

                setBatterStatCategories(settings.batter_stat_categories || []);
                setPitcherStatCategories(settings.pitcher_stat_categories || []);
                setScoringType(settings.scoring_type || '');
                setRosterPositionsConfig(settings.roster_positions || {});
                setForeignerActiveLimit(settings.foreigner_active_limit);

                const minIP = settings.min_innings_pitched_per_week;
                if (minIP && minIP !== 'No minimum') {
                    const parsed = parseFloat(minIP);
                    if (!isNaN(parsed)) setMinIPRequired(parsed);
                }

                const maxAcq = settings.max_acquisitions_per_week;
                if (maxAcq && maxAcq !== 'No limit') {
                    const parsed = parseInt(maxAcq);
                    if (!isNaN(parsed)) setMaxAcquisitions(parsed);
                }

                if (Array.isArray(payload.roster)) {
                    setRoster(payload.roster);
                    skipInitialRosterFetchRef.current = true;
                    setLoading(false);
                }

                if (payload.startingStatus) {
                    setStartingStatus({
                        lineupByPlayerId: payload.startingStatus.lineup_by_player_id || {},
                        lineupTeams: new Set(payload.startingStatus.lineup_teams || []),
                        pitcherPlayerIds: new Set((payload.startingStatus.pitcher_player_ids || []).map(String)),
                    });
                    skipInitialStartingStatusFetchRef.current = true;
                }

                if (payload.weeklyIP !== undefined || payload.weeklyAddCount !== undefined || payload.weeklyAddLimit !== undefined) {
                    setWeeklyIP(payload.weeklyIP ?? null);
                    if (payload.weeklyWeek !== undefined) setWeeklyWeek(payload.weeklyWeek);
                    setWeeklyAddCount(payload.weeklyAddCount ?? 0);
                    if (payload.weeklyAddLimit !== undefined) {
                        setMaxAcquisitions(payload.weeklyAddLimit ?? null);
                    }
                    skipInitialWeeklyIpFetchRef.current = true;
                }

                if (Array.isArray(payload.eliminated)) {
                    setEliminated(payload.eliminated);
                }

                if (payload.settings?.lock_eliminated_teams) {
                    setLockEliminatedTeams(payload.settings.lock_eliminated_teams);
                }

                if (payload.playerStats) {
                    setBatterStats(payload.playerStats.batter || {});
                    setPitcherStats(payload.playerStats.pitcher || {});
                    statsSeedRef.current = { window: 'Today', date: payload.initialSelectedDate || null };
                }

                if (payload.dailyStatsForTotals || payload.playerStats) {
                    // 精簡版 bootstrap 不重複傳同一份資料，這裡共用 playerStats
                    setDailyStatsForTotals(payload.dailyStatsForTotals || payload.playerStats);
                    skipInitialDailyTotalsFetchRef.current = true;
                }

                if (payload.rosterPercentageMap) {
                    setRosterPercentageMap(payload.rosterPercentageMap);
                    skipInitialRosterPercentageFetchRef.current = true;
                }

                if (payload.activeTradePlayerIds) {
                    setActiveTradePlayerIds(new Set(payload.activeTradePlayerIds.map(String)));
                    skipInitialActiveTradesFetchRef.current = true;
                }

                if (payload.watchedIds) {
                    setWatchedPlayerIds(new Set(payload.watchedIds.map(String)));
                    skipInitialWatchedFetchRef.current = true;
                }

                if (payload.pendingTradeCount !== undefined && payload.pendingTradeCount !== null) {
                    setPendingTradeCount(payload.pendingTradeCount);
                    skipInitialPendingTradeCountFetchRef.current = true;
                }
            } catch (err) {
                console.error('Failed to fetch roster bootstrap:', err);
            } finally {
                setBootstrapReady(true);
            }
        };

        fetchBootstrap();
    }, [leagueId]);

    useEffect(() => {
        if (!bootstrapReady) return;

        if (skipInitialStartingStatusFetchRef.current) {
            skipInitialStartingStatusFetchRef.current = false;
            return;
        }

        const fetchStartingStatus = async () => {
            const dateForStatus = selectedDate || getTodayTW();
            try {
                const res = await fetch(`/api/starting-status?date=${dateForStatus}`);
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
    }, [selectedDate, bootstrapReady]);

    // Fetch roster when selectedDate changes
    useEffect(() => {
        if (!selectedDate) return;

        if (!bootstrapReady) return;

        if (skipInitialRosterFetchRef.current) {
            skipInitialRosterFetchRef.current = false;
            return;
        }

        const fetchRosterForDate = async () => {
            setLoading(true);
            await refreshRoster();
            setLoading(false);
        };

        fetchRosterForDate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedDate, bootstrapReady]);



    // Fetch Weekly IP & Add Count
    useEffect(() => {
        if (!myManagerId || !leagueId) return;

        if (!bootstrapReady) return;

        if (skipInitialWeeklyIpFetchRef.current) {
            skipInitialWeeklyIpFetchRef.current = false;
            return;
        }

        const fetchWeeklyIP = async () => {
            try {
                const res = await fetch(`/api/league/${leagueId}/weekly-ip?manager_id=${myManagerId}&date=${getTodayTW()}${useBoxscore ? '&source=boxscore' : ''}`);
                const data = await res.json();
                if (data.success) {
                    setWeeklyIP(data.ip);
                    setWeeklyWeek(data.weekNumber ? { number: data.weekNumber, start: data.weekStart, end: data.weekEnd } : null);
                    setWeeklyAddCount(data.addCount || 0);
                    if (data.weeklyAddLimit !== undefined) {
                        setMaxAcquisitions(data.weeklyAddLimit ?? null);
                    }
                }
            } catch (e) { console.error('Failed to fetch weekly IP:', e); }
        };
        fetchWeeklyIP();
    }, [leagueId, myManagerId, bootstrapReady, useBoxscore, boxTick]);

    // 頁首「本週對戰」：選到的日期所屬那一週、自己那一場（輕量 API，只回自己的對戰）
    useEffect(() => {
        if (!leagueId || !selectedDate || !bootstrapReady) return;
        let cancelled = false;
        fetch(`/api/league/${leagueId}/matchups/mine?date=${selectedDate}`, { cache: 'no-store' })
            .then((r) => r.json())
            .then((json) => { if (!cancelled) setWeekMatchup(json?.success && json.matchup ? { matchup: json.matchup, settings: json.settings, week: json.week } : null); })
            .catch(() => { if (!cancelled) setWeekMatchup(null); });
        return () => { cancelled = true; };
    }, [leagueId, selectedDate, bootstrapReady, boxTick]);

    // 即時數據模式、而且看的是「今天」：再抓今天的原料，在前端把差額併進本週對戰、重算比分
    useEffect(() => {
        if (!useBoxscore || !leagueId || !bootstrapReady || selectedDate !== getTodayTW()) { setWeekTodayBox(null); return; }
        let cancelled = false;
        fetch(`/api/league/${leagueId}/matchups/today-box`, { cache: 'no-store' })
            .then((r) => r.json())
            .then((json) => { if (!cancelled) setWeekTodayBox(json?.success ? json : null); })
            .catch(() => { if (!cancelled) setWeekTodayBox(null); });
        return () => { cancelled = true; };
    }, [useBoxscore, leagueId, selectedDate, bootstrapReady, boxTick]);

    // Fetch Roster Percentage
    useEffect(() => {
        if (!bootstrapReady) return;

        if (skipInitialRosterPercentageFetchRef.current) {
            skipInitialRosterPercentageFetchRef.current = false;
            return;
        }

        const fetchRosterPercentage = async () => {
            try {
                const res = await fetch('/api/playerslist?available=true');
                const data = await res.json();
                if (data.success && data.players) {
                    const map = {};
                    data.players.forEach(p => {
                        if (p.player_id) map[p.player_id] = p.roster_percentage ?? 0;
                    });
                    setRosterPercentageMap(map);
                }
            } catch (e) { console.error('Failed to fetch roster percentage:', e); }
        };
        fetchRosterPercentage();
    }, [bootstrapReady]);

    // Fetch Active Trade Player IDs (for lock check)
    useEffect(() => {
        const fetchActiveTrades = async () => {
            if (!myManagerId) return;

            if (!bootstrapReady) return;

            if (skipInitialActiveTradesFetchRef.current) {
                skipInitialActiveTradesFetchRef.current = false;
                return;
            }

            try {
                const res = await fetch(`/api/trade/list?league_id=${leagueId}&manager_id=${myManagerId}`);
                const data = await res.json();
                if (data.success && data.trades) {
                    const tradeIds = new Set();
                    data.trades.forEach(t => {
                        const status = t.status?.toLowerCase();
                        if (status === 'pending' || status === 'accepted') {
                            (t.initiator_player_ids || []).forEach(id => tradeIds.add(id));
                            (t.recipient_player_ids || []).forEach(id => tradeIds.add(id));
                        }
                    });
                    setActiveTradePlayerIds(tradeIds);
                }
            } catch (e) {
                console.error('Failed to fetch active trades:', e);
            }
        };
        fetchActiveTrades();
    }, [leagueId, myManagerId, bootstrapReady]);

    // Stats
    useEffect(() => {
        if (!bootstrapReady) return;

        const seed = statsSeedRef.current;
        statsSeedRef.current = null;
        if (seed && seed.window === timeWindow && (!seed.date || seed.date === selectedDate)) return;

        const reqId = ++statsReqRef.current; // 只採用最後一次請求的結果
        const fetchStats = async () => {
            if (!timeWindow) return;
            setStatsLoading(true);
            try {
                const newBatterStats = {};
                const newPitcherStats = {};

                if (timeWindow === 'Today') {
                    // Use daily APIs (POST, flat array response) — 與下面「合計」共用同一個請求
                    const [batterData, pitcherData] = await fetchDailyStatsArrays(leagueId, selectedDate, useBoxscore ? 'boxscore' : null);
                    // Daily APIs return flat arrays (no {success, stats} wrapper)
                    if (Array.isArray(batterData)) batterData.forEach(s => { if (s.player_id) newBatterStats[s.player_id] = s; });
                    if (Array.isArray(pitcherData)) pitcherData.forEach(s => { if (s.player_id) newPitcherStats[s.player_id] = s; });
                } else {
                    // Use summary APIs (GET, {success, stats} wrapper)
                    const batterUrl = `/api/playerStats/batting-summary?time_window=${encodeURIComponent(timeWindow)}&league_id=${encodeURIComponent(leagueId)}`;
                    const pitcherUrl = `/api/playerStats/pitching-summary?time_window=${encodeURIComponent(timeWindow)}&league_id=${encodeURIComponent(leagueId)}`;
                    const [batterRes, pitcherRes] = await Promise.all([
                        fetch(batterUrl, { cache: 'no-store' }),
                        fetch(pitcherUrl, { cache: 'no-store' })
                    ]);
                    const batterData = await batterRes.json();
                    const pitcherData = await pitcherRes.json();
                    if (batterData.success && batterData.stats) batterData.stats.forEach(s => newBatterStats[s.player_id] = s);
                    if (pitcherData.success && pitcherData.stats) pitcherData.stats.forEach(s => newPitcherStats[s.player_id] = s);
                }

                if (reqId !== statsReqRef.current) return;
                setBatterStats(newBatterStats);
                setPitcherStats(newPitcherStats);
            } catch (err) {
                console.error('Failed to fetch stats:', err);
                if (reqId === statsReqRef.current) { setBatterStats({}); setPitcherStats({}); }
            } finally {
                if (reqId === statsReqRef.current) setStatsLoading(false);
            }
        };
        fetchStats();
    }, [timeWindow, selectedDate, leagueId, bootstrapReady, useBoxscore, boxTick]);

    // 選到的日期（Today）：球隊已登錄當天比賽數據、球員卻沒有數據 → 顯示「未上場」；二軍期間 → 顯示「二軍」
    useEffect(() => {
        if (timeWindow !== 'Today' || !selectedDate) { setDnpIds(new Set()); setMinorIds(new Set()); return; }
        let cancelled = false;
        fetch(`/api/playerStats/game-day-status?date=${selectedDate}`)
            .then((r) => r.json())
            .then((d) => { if (!cancelled) { setDnpIds(new Set((d?.dnp_player_ids || []).map(String))); setMinorIds(new Set((d?.minor_player_ids || []).map(String))); } })
            .catch(() => { if (!cancelled) { setDnpIds(new Set()); setMinorIds(new Set()); } });
        return () => { cancelled = true; };
    }, [timeWindow, selectedDate]);

    // Daily stats for category totals (always based on selectedDate, independent of timeWindow)
    useEffect(() => {
        if (!bootstrapReady) return;

        if (skipInitialDailyTotalsFetchRef.current) {
            skipInitialDailyTotalsFetchRef.current = false;
            return;
        }

        const fetchDailyStatsForTotals = async () => {
            if (!selectedDate || !leagueId) {
                setDailyStatsForTotals({});
                return;
            }

            const totalsReqId = ++totalsReqRef.current;
            setTotalsLoading(true);
            try {
                const totalsMap = {};
                const batterTotalsMap = {};
                const pitcherTotalsMap = {};
                const [batterData, pitcherData] = await fetchDailyStatsArrays(leagueId, selectedDate, useBoxscore ? 'boxscore' : null);
                if (Array.isArray(batterData)) batterData.forEach((s) => { if (s.player_id) batterTotalsMap[s.player_id] = s; });
                if (Array.isArray(pitcherData)) pitcherData.forEach((s) => { if (s.player_id) pitcherTotalsMap[s.player_id] = s; });

                if (totalsReqId !== totalsReqRef.current) return;
                setDailyStatsForTotals({ batter: batterTotalsMap, pitcher: pitcherTotalsMap });
            } catch (err) {
                console.error('Failed to fetch daily totals stats:', err);
                if (totalsReqId === totalsReqRef.current) setDailyStatsForTotals({});
            } finally {
                if (totalsReqId === totalsReqRef.current) setTotalsLoading(false);
            }
        };

        fetchDailyStatsForTotals();
    }, [selectedDate, leagueId, bootstrapReady, useBoxscore, boxTick]);

    // Fetch Pending Trades Count
    useEffect(() => {
        if (!leagueId || !myManagerId) return;
        if (!bootstrapReady) return;

        if (skipInitialPendingTradeCountFetchRef.current) {
            skipInitialPendingTradeCountFetchRef.current = false;
            return;
        }

        const fetchTrades = async () => {
            try {
                const res = await fetch(`/api/trade/count?league_id=${leagueId}&manager_id=${myManagerId}`);
                const data = await res.json();
                if (data.success) {
                    setPendingTradeCount(data.count);
                }
            } catch (err) { console.error('Failed to fetch pending trades count:', err); }
        };
        fetchTrades();
    }, [leagueId, myManagerId, showMyTradesModal, bootstrapReady]);

    // Fetch watched players
    useEffect(() => {
        if (!leagueId || !myManagerId) return;

        if (!bootstrapReady) return;

        if (skipInitialWatchedFetchRef.current) {
            skipInitialWatchedFetchRef.current = false;
            return;
        }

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
    }, [leagueId, myManagerId, bootstrapReady]);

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

    const getPlayerStat = (playerId, statKey, playerType) => {
        if (!playerId || playerId === 'empty') return '-';
        
        // Determine stats map based on player type
        const isPitcher = playerType === 'pitcher';
        const stats = isPitcher ? pitcherStats[playerId] : batterStats[playerId];
        
        if (!stats) return '-';
        let fieldName = statKey;
        const matches = statKey.match(/\(([^)]+)\)/g);
        if (matches) fieldName = matches[matches.length - 1].replace(/[()]/g, '');
        const fieldKey = fieldName.toLowerCase();
        const value = stats[fieldKey];
        
        // === 改成下方這樣：先經過 formatStat 格式化再回傳 ===
        if (isInfiniteRate(fieldName, stats)) return 'INF';
        return formatStat(value, fieldName); 
    };

    const formatStat = (value, statKey) => {
        if (value === '-' || value === null || value === undefined) return '-';
        // === 加上這一行：如果是 INF 字串，直接原樣回傳，不丟進格式化工具 ===
        if (value === 'INF') return 'INF'; 
        
        const formatted = formatStatDisplayValue(value, statKey);
        if (formatted !== value) return formatted;
        if (Number(value) === 0) return <span className="text-slate-500 font-bold">0</span>;
        return value;
    };

    // Move Restriction Helper
    const getGameStartedInfo = (player, gameDate) => {
        if (!gameDate || !player.game_info) return null;

        const todayStr = getTodayTW();
        if (gameDate !== todayStr) return null;
        if (!player.game_info.time) return null;
        if (player.game_info.is_postponed) return null;

        try {
            const gameTimeUTC = new Date(player.game_info.time);
            
            if (isNaN(gameTimeUTC.getTime())) {
                return null;
            }
            
            const nowUTC = new Date();
            if (nowUTC >= gameTimeUTC) {
                const minutesElapsed = Math.floor((nowUTC - gameTimeUTC) / 60000);
                return { isStarted: true, minutesElapsed };
            }
        } catch (e) {
            return null;
        }

        return null;
    };

    const isGameStartedForPlayer = (player, gameDate) => {
        const started = getGameStartedInfo(player, gameDate);
        return started && started.isStarted === true;
    };

    const isMoveAllowedForDate = (player, gameDate) => {
        if (!gameDate) return true;

        // 1. Past Date Check
        const todayStr = getTodayTW();

        if (gameDate < todayStr) return false;

        // 2. Game Time Check (Only for Today)
        if (gameDate === todayStr && player.game_info && player.game_info.time) {
            // game_info.time is stored as timestamptz (e.g., '2026-03-09 10:35:00+00')
            // Compare directly using UTC
            try {
                const gameTimeUTC = new Date(player.game_info.time);
                
                if (isNaN(gameTimeUTC.getTime())) {
                    return true; // Allow if can't parse
                }
                
                const nowUTC = new Date();
                const isGameStarted = nowUTC >= gameTimeUTC;

                if (isGameStarted && !player.game_info.is_postponed) {
                    // Starter Locked - cannot move
                    if (!['BN', 'NA'].includes(player.position)) {
                        return false;
                    }
                    // BN/NA are allowed to move (but target restricted)
                }
            } catch (e) {
                return true; // Allow if error
            }
        }

        return true;
    };

    const isMoveAllowed = (player) => isMoveAllowedForDate(player, selectedDate);

    // Drop Lock Helper - Check if player cannot be dropped due to game start
    const isDropLockedByGameStart = (player) => {
        if (!player || !player.game_info) return false;

        // Only lock drop for starters (not BN/NA)
        if (['BN', 'NA'].includes(player.position)) return false;

        // Check if game has started (not postponed)
        if (player.game_info.is_postponed) return false;

        const todayStr = getTodayTW();

        // Only check for today's games
        if (selectedDate !== todayStr) return false;

        if (player.game_info.time) {
            // game_info.time is stored as timestamptz
            const gameTimeUTC = new Date(player.game_info.time);
            const nowUTC = new Date();
            const isGameStarted = nowUTC >= gameTimeUTC;
            return isGameStarted;
        }

        return false;
    };

    const hasPlayableGame = (player) => {
        return !!player?.game_info && !player.game_info.is_postponed;
    };

    // Start Active priority:
    // 1) Has game + confirmed starter
    // 2) Has game
    // 3) Has game + confirmed non-starter (batters only)
    // 4) No game
    const getStartActivePriority = (player) => {
        if (!hasPlayableGame(player)) return 4;

        const playerType = String(player?.batter_or_pitcher || '').toLowerCase();
        const pid = String(player?.player_id || '');

        if (playerType === 'pitcher') {
            return startingStatus.pitcherPlayerIds.has(pid) ? 1 : 2;
        }

        if (playerType === 'batter') {
            const teamLineupPublished = startingStatus.lineupTeams.has(player.team);
            if (!teamLineupPublished) return 2;

            const battingNo = startingStatus.lineupByPlayerId[pid];
            return battingNo ? 1 : 3;
        }

        return 2;
    };

    const getEligibleActivePositions = (player) => {
        const positions = player.position_list
            ? player.position_list.split(',').map(pos => pos.trim()).filter(Boolean)
            : [];

        if (player.position && ACTIVE_POSITIONS_ORDER.includes(player.position)) {
            positions.push(player.position);
        }

        if (player.batter_or_pitcher === 'batter') {
            positions.push('Util');
        }

        if (player.batter_or_pitcher === 'pitcher') {
            positions.push('P');
        }

        return [...new Set(positions)].filter(pos => ACTIVE_POSITIONS_ORDER.includes(pos) && (parseInt(rosterPositionsConfig[pos], 10) || 0) > 0);
    };

    const buildAutoStartPlan = (rosterForDate, gameDate) => {
        console.log(`\n📋 Building auto start plan for ${gameDate}`);
        
        const rosterPlayers = rosterForDate.filter(player => !player.isEmpty && player.player_id !== 'empty');
        console.log(`📊 Total players in roster: ${rosterPlayers.length}`);
        
        // Analyze all players with games today
        const todayStr = getTodayTW();
        if (gameDate === todayStr) {
            const playersWithGames = rosterPlayers.filter(p => p.game_info && !p.game_info.is_postponed);
            console.log(`\n⏰ Game time status (${playersWithGames.length} players with games today):`);
            
            playersWithGames.forEach(p => {
                const started = getGameStartedInfo(p, gameDate);
                if (started) {
                    console.log(`  🎮 STARTED: ${p.name} (${p.position}) - 已開賽 ${started.minutesElapsed} 分鐘 | ${p.game_info.is_home ? 'vs' : '@'} ${p.game_info.opponent}`);
                } else if (p.game_info.time) {
                    try {
                        const gameTime = new Date(p.game_info.time).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false});
                        console.log(`  ⏳ UPCOMING: ${p.name} (${p.position}) - ${gameTime} | ${p.game_info.is_home ? 'vs' : '@'} ${p.game_info.opponent}`);
                    } catch (e) {
                        console.log(`  ⏳ UPCOMING: ${p.name} (${p.position}) - TBD | ${p.game_info.is_home ? 'vs' : '@'} ${p.game_info.opponent}`);
                    }
                }
            });
        }
        
        // Identify locked players (active starters that cannot move)
        const fixedPlayerIds = new Set(
            rosterPlayers
                .filter(player => ACTIVE_POSITIONS_ORDER.includes(player.position) && !isMoveAllowedForDate(player, gameDate))
                .map(player => player.player_id)
        );
        
        if (fixedPlayerIds.size > 0) {
            console.log(`\n🔒 Locked active starters (cannot move to bench):`);
            rosterPlayers
                .filter(p => fixedPlayerIds.has(p.player_id))
                .forEach(p => {
                    const started = getGameStartedInfo(p, gameDate);
                    if (started) {
                        console.log(`  🚫 ${p.name} (${p.position}) - 已開賽 ${started.minutesElapsed} 分鐘`);
                    } else {
                        console.log(`  🚫 ${p.name} (${p.position})`);
                    }
                });
        }

        const availableSlots = [];
        ACTIVE_POSITIONS_ORDER.forEach(position => {
            const total = parseInt(rosterPositionsConfig[position], 10) || 0;
            const fixedCount = rosterPlayers.filter(player => fixedPlayerIds.has(player.player_id) && player.position === position).length;
            const remaining = Math.max(0, total - fixedCount);
            for (let index = 0; index < remaining; index += 1) {
                availableSlots.push({ id: `${position}-${index}`, position });
            }
        });
        
        console.log(`📌 Available slots: ${ACTIVE_POSITIONS_ORDER.map(pos => `${pos}:${availableSlots.filter(s => s.position === pos).length}`).join(', ')}`);

        const candidates = rosterPlayers
            .filter(player => !fixedPlayerIds.has(player.player_id))
            .filter(player => !['NA', 'IL', 'MINOR', 'MN'].includes(String(player.position || '').toUpperCase()))
            .filter(player => !(player.position === 'BN' && !isMoveAllowedForDate(player, gameDate)))
            // 🔴 CRITICAL: Exclude already-started players - they cannot move to active slots
            .filter(player => {
                if (isGameStartedForPlayer(player, gameDate)) {
                    const started = getGameStartedInfo(player, gameDate);
                    console.log(`🚫 EXCLUDE: ${player.name} (${player.position}) - 已開賽 ${started.minutesElapsed} 分鐘，不能激活`);
                    return false;
                }
                return true;
            })
            .map(player => {
                const eligibleSlots = getEligibleActivePositions(player)
                    .flatMap(position => availableSlots.filter(slot => slot.position === position))
                    .sort((left, right) => {
                        if (left.position === player.position && right.position !== player.position) return -1;
                        if (right.position === player.position && left.position !== player.position) return 1;
                        return ACTIVE_POSITIONS_ORDER.indexOf(left.position) - ACTIVE_POSITIONS_ORDER.indexOf(right.position);
                    });

                return { player, eligibleSlots };
            })
            .filter(entry => entry.eligibleSlots.length > 0)
            .sort((left, right) => {
                const leftPriority = getStartActivePriority(left.player);
                const rightPriority = getStartActivePriority(right.player);
                if (leftPriority !== rightPriority) {
                    return leftPriority - rightPriority;
                }
                if (left.eligibleSlots.length !== right.eligibleSlots.length) {
                    return left.eligibleSlots.length - right.eligibleSlots.length;
                }
                const leftStarts = ACTIVE_POSITIONS_ORDER.includes(left.player.position) ? 0 : 1;
                const rightStarts = ACTIVE_POSITIONS_ORDER.includes(right.player.position) ? 0 : 1;
                if (leftStarts !== rightStarts) {
                    return leftStarts - rightStarts;
                }
                return left.player.name.localeCompare(right.player.name);
            });

        console.log(`🔍 Candidates for assignment (${candidates.length}):`, candidates.map(c => `${c.player.name}(${c.player.position}→${c.eligibleSlots.map(s => s.position).join(',')})`).join(', '));

        const candidateById = new Map(candidates.map(entry => [entry.player.player_id, entry]));
        const slotMatches = new Map();

        const tryMatch = (candidate, visited) => {
            for (const slot of candidate.eligibleSlots) {
                if (visited.has(slot.id)) continue;
                visited.add(slot.id);

                const matchedPlayerId = slotMatches.get(slot.id);
                if (!matchedPlayerId || tryMatch(candidateById.get(matchedPlayerId), visited)) {
                    slotMatches.set(slot.id, candidate.player.player_id);
                    return true;
                }
            }

            return false;
        };

        candidates.forEach(candidate => {
            tryMatch(candidate, new Set());
        });

        const desiredPositions = new Map();

        rosterPlayers.forEach(player => {
            if (fixedPlayerIds.has(player.player_id)) {
                desiredPositions.set(player.player_id, player.position);
            }
        });

        for (const [slotId, playerId] of slotMatches.entries()) {
            const slot = availableSlots.find(entry => entry.id === slotId);
            if (slot) {
                desiredPositions.set(playerId, slot.position);
            }
        }

        const assignedCounts = ACTIVE_POSITIONS_ORDER.reduce((acc, position) => {
            acc[position] = 0;
            return acc;
        }, {});

        desiredPositions.forEach(position => {
            if (assignedCounts[position] !== undefined) {
                assignedCounts[position] += 1;
            }
        });

        ACTIVE_POSITIONS_ORDER.forEach(position => {
            const capacity = parseInt(rosterPositionsConfig[position], 10) || 0;
            if (capacity <= 0) return;

            const keepers = rosterPlayers
                .filter(player => player.position === position)
                .filter(player => !desiredPositions.has(player.player_id))
                .sort((left, right) => {
                    const leftPriority = getStartActivePriority(left);
                    const rightPriority = getStartActivePriority(right);
                    if (leftPriority !== rightPriority) {
                        return leftPriority - rightPriority;
                    }
                    return left.name.localeCompare(right.name);
                });

            for (const keeper of keepers) {
                if (assignedCounts[position] >= capacity) break;
                desiredPositions.set(keeper.player_id, position);
                assignedCounts[position] += 1;
            }
        });

        rosterPlayers.forEach(player => {
            if (!desiredPositions.has(player.player_id)) {
                desiredPositions.set(player.player_id, ACTIVE_POSITIONS_ORDER.includes(player.position) ? 'BN' : player.position);
            }
        });

        // Log final plan
        console.log(`\n✅ Final desired positions:`);
        
        // Count changes
        let benches = 0;
        let activations = 0;
        const excludedStarted = rosterPlayers.filter(p => isGameStartedForPlayer(p, gameDate) && ACTIVE_POSITIONS_ORDER.includes(p.position));
        
        rosterPlayers.forEach(player => {
            const desired = desiredPositions.get(player.player_id);
            if (desired !== player.position) {
                if (desired === 'BN') {
                    benches++;
                } else if (ACTIVE_POSITIONS_ORDER.includes(desired)) {
                    activations++;
                }
                console.log(`  ${player.name}: ${player.position} → ${desired}`);
            }
        });

        if (excludedStarted.length > 0) {
            console.log(`\n🚫 Excluded from activation (已開賽球員): ${excludedStarted.length}`);
            excludedStarted.forEach(p => {
                const started = getGameStartedInfo(p, gameDate);
                console.log(`  ${p.name} (${p.position}) - 已開賽 ${started.minutesElapsed} 分鐘`);
            });
        }
        
        console.log(`\n📊 Summary: ${benches} bench moves, ${activations} activations, ${excludedStarted.length} excluded (started)`);

        return { desiredPositions, fixedPlayerIds };
    };

    const applyRosterMove = async (playerId, currentPosition, targetPosition, gameDate) => {
        const response = await fetch(`/api/league/${leagueId}/roster/move`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                managerId: myManagerId,
                playerId,
                currentPosition,
                targetPosition,
                gameDate,
            })
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.error || '更新陣容失敗');
        }

        return data;
    };

    const resolveStartActiveDates = (mode) => {
        const today = getTodayTW();
        const preferredStart = availableDates.includes(today) ? today : selectedDate;
        const startIdx = Math.max(0, availableDates.indexOf(preferredStart));

        if (mode === 'five-days') {
            return availableDates.slice(startIdx, startIdx + 5);
        }

        return preferredStart ? [preferredStart] : [];
    };

    const executeStartActiveForDate = async (gameDate) => {
        console.log(`🔄 Executing Start Active for ${gameDate}`);
        
        try {
            const res = await fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}&game_date=${gameDate}`);
            const data = await res.json();
            
            if (!res.ok || !data.success) {
                throw new Error(data.error || `Failed to load roster for ${gameDate}`);
            }

            const rosterForDate = data.roster || [];
            const { desiredPositions, fixedPlayerIds } = buildAutoStartPlan(rosterForDate, gameDate);
            const rosterPlayers = rosterForDate.filter(player => !player.isEmpty && player.player_id !== 'empty');
            const currentPositions = new Map(rosterPlayers.map(player => [player.player_id, player.position]));

            // Build locked positions map from fixedPlayerIds
            const lockedByPosition = new Map();
            const lockedPlayers = [];
            rosterPlayers.forEach(player => {
                if (fixedPlayerIds.has(player.player_id) && ACTIVE_POSITIONS_ORDER.includes(player.position)) {
                    lockedByPosition.set(player.position, { name: player.name, player_id: player.player_id });
                    lockedPlayers.push(player);
                }
            });

            const playersToBench = rosterPlayers
                .filter(player => ACTIVE_POSITIONS_ORDER.includes(player.position))
                .filter(player => !fixedPlayerIds.has(player.player_id))
                .filter(player => desiredPositions.get(player.player_id) !== player.position)
                .sort((left, right) => ACTIVE_POSITIONS_ORDER.indexOf(left.position) - ACTIVE_POSITIONS_ORDER.indexOf(right.position));

            console.log(`\n🔐 Protected from benching (${lockedPlayers.length}):`);
            lockedPlayers.forEach(p => {
                const started = getGameStartedInfo(p, gameDate);
                if (started) {
                    console.log(`  🚫 ${p.name} (${p.position}) - 已開賽 ${started.minutesElapsed} 分鐘 | ${p.game_info?.is_home ? 'vs' : '@'} ${p.game_info?.opponent}`);
                } else {
                    console.log(`  🚫 ${p.name} (${p.position}) - 保護中`);
                }
            });

            console.log(`\n📥 Will bench (${playersToBench.length}):`, playersToBench.map(p => `${p.name}(${p.position})`).join(', ') || 'none');

            // Filter playersToActivate: exclude those whose target position is occupied by a locked player
            const playersToActivate = rosterPlayers
                .filter(player => desiredPositions.get(player.player_id))
                .filter(player => ACTIVE_POSITIONS_ORDER.includes(desiredPositions.get(player.player_id)))
                .filter(player => desiredPositions.get(player.player_id) !== player.position)
                .filter(player => {
                    const targetPos = desiredPositions.get(player.player_id);
                    return !lockedByPosition.has(targetPos);
                })
                .sort((left, right) => {
                    const leftTarget = ACTIVE_POSITIONS_ORDER.indexOf(desiredPositions.get(left.player_id));
                    const rightTarget = ACTIVE_POSITIONS_ORDER.indexOf(desiredPositions.get(right.player_id));
                    return leftTarget - rightTarget;
                });

            console.log(`📊 Plan: bench ${playersToBench.length}, activate ${playersToActivate.length}`);

            console.log(`\n📋 Activation targets (${playersToActivate.length}):`);
            playersToActivate.forEach(p => {
                const targetPos = desiredPositions.get(p.player_id);
                console.log(`  ✅ ${p.name} (${p.position}) → ${targetPos}`);
            });

            const moveDetails = [];

            // Bench moves first
            console.log(`\n⏳ Executing bench moves...`);
            let benchCount = 0;
            for (const player of playersToBench) {
                const currentPosition = currentPositions.get(player.player_id);
                if (currentPosition === 'BN') continue;

                console.log(`  ▶️ ${player.name}: ${currentPosition} → BN`);
                await applyRosterMove(player.player_id, currentPosition, 'BN', gameDate);
                currentPositions.set(player.player_id, 'BN');
                moveDetails.push({ name: player.name, from: currentPosition, to: 'BN' });
                benchCount++;
            }
            console.log(`  ✅ Benched: ${benchCount}`);

            // Activate moves
            console.log(`\n⏳ Executing activation moves...`);
            let activateCount = 0;
            for (const player of playersToActivate) {
                const targetPosition = desiredPositions.get(player.player_id);
                const currentPosition = currentPositions.get(player.player_id);

                if (!targetPosition || currentPosition === targetPosition) continue;

                // Double-check target position not occupied by a locked player
                if (lockedByPosition.has(targetPosition)) {
                    console.log(`  ⚠️  ${player.name}: target ${targetPosition} locked, skip`);
                    continue;
                }

                console.log(`  ▶️ ${player.name}: ${currentPosition} → ${targetPosition}`);
                await applyRosterMove(player.player_id, currentPosition, targetPosition, gameDate);
                currentPositions.set(player.player_id, targetPosition);
                moveDetails.push({ name: player.name, from: currentPosition, to: targetPosition });
                activateCount++;
            }
            console.log(`  ✅ Activated: ${activateCount}`);

            console.log(`\n📊 Total: ${moveDetails.length} moves completed\n`);
            return moveDetails;
        } catch (error) {
            console.error(`❌ executeStartActiveForDate error: ${error.message}`);
            throw error;
        }
    };

    const handleStartActive = async (mode = 'today') => {
        if (!myManagerId || !selectedDate || isAutoStarting || loading || actionLoading) return;
        if (Object.keys(rosterPositionsConfig).length === 0) return;

        const datesToRun = resolveStartActiveDates(mode);
        if (datesToRun.length === 0) {
            setNotification({ type: 'error', message: '排出最佳陣容失敗', details: ['找不到有效的賽程日期。'] });
            setTimeout(() => setNotification(null), 3000);
            return;
        }

        setIsAutoStarting(true);
        setActionLoading(true);
        setNotification(null);

        try {
            const isMultiDay = mode === 'five-days';
            let todayMoveDetails = [];
            let anyMove = false;

            for (let i = 0; i < datesToRun.length; i += 1) {
                const gameDate = datesToRun[i];
                const moveDetails = await executeStartActiveForDate(gameDate);
                if (moveDetails.length > 0) {
                    anyMove = true;
                    if (!isMultiDay && i === 0) {
                        todayMoveDetails = moveDetails;
                    }
                }
            }

            await refreshRoster();

            if (!anyMove) {
                setNotification({ type: 'success', message: '已經是最佳陣容', details: ['所有可出賽的非 NA 球員都已在最適合的先發格。'] });
                setTimeout(() => setNotification(null), 2500);
                return;
            }

            if (isMultiDay) {
                setNotification({ type: 'success', message: '完成', details: [] });
                setTimeout(() => setNotification(null), 2500);
            } else {
                // 先列「上場」的，再列「退到板凳」的
                const moves = [...todayMoveDetails].sort((a, b) => (a.to === 'BN') - (b.to === 'BN'));
                const upCount = moves.filter(m => m.to !== 'BN').length;
                const downCount = moves.length - upCount;
                setNotification({
                    type: 'success',
                    message: '已排出今日最佳陣容',
                    subtitle: `上場 ${upCount} 位・退到板凳 ${downCount} 位`,
                    moves
                });
                setTimeout(() => setNotification(null), 6000);
            }
        } catch (err) {
            console.error('Failed to auto-start roster:', err);
            await refreshRoster();
            setNotification({
                type: 'error',
                message: '排出最佳陣容失敗',
                details: [errMsg(err, '無法調整先發陣容。')]
            });
            setTimeout(() => setNotification(null), 4000);
        } finally {
            setActionLoading(false);
            setIsAutoStarting(false);
        }
    };

    // Badge Helper
    const renderPlayerBadges = (player) => {
        if (player.player_id === 'empty') return null;
        const badges = [];

        if (isForeigner(player)) {
            badges.push(<span key="f" title="Foreign Player" className="w-5 h-5 flex items-center justify-center rounded-full bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">F</span>);
        }
        const status = (player.real_life_status || '').toUpperCase();
        if (status.includes('MN') || status.includes('MINOR') || status === 'NA') {
            badges.push(<span key="na" className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-yellow-500/20 text-yellow-700 dark:text-yellow-300 border border-yellow-500/30">NA</span>);
        }
        if (status.includes('DEREGISTERED') || status === 'DR' || status === 'D') {
            badges.push(<span key="dr" className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/30">DR</span>);
        }
        if (status.includes('UNREGISTERED') || status === 'NR') {
            badges.push(<span key="nr" className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/30">NR</span>);
        }
        return <div className="flex items-center gap-1">{badges}</div>;
    };

    const renderStartingBadge = (player) => {
        if (!player || player.player_id === 'empty') return null;

        const playerType = (player.batter_or_pitcher || '').toLowerCase();
        const pid = String(player.player_id || '');
        if (!pid) return null;

        if (playerType === 'batter' && startingStatus.lineupTeams.has(player.team)) {
            const battingNo = startingStatus.lineupByPlayerId[pid];
            if (battingNo) {
                return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-600 text-white" title="先發名單">{battingNo}</span>;
            }
            return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-600 text-white" title="不在先發名單">X</span>;
        }

        if (playerType === 'pitcher' && startingStatus.pitcherPlayerIds.has(pid)) {
            return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-600 text-white" title="今日先發投手">V</span>;
        }

        return null;
    };

    // Roster Construction
    const ACTIVE_POSITIONS_ORDER = ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util', 'SP', 'RP', 'P'];

    // Generate Full Roster with Empties
    const generateRosterWithEmptySlots = (currentRoster, config) => {
        const result = [...currentRoster];
        const positionsToCheck = ACTIVE_POSITIONS_ORDER.filter(pos => config[pos] > 0);
        positionsToCheck.forEach(pos => {
            const limit = config[pos] || 0;
            const currentCount = currentRoster.filter(p => p.position === pos).length;
            if (currentCount < limit) {
                const needed = limit - currentCount;
                for (let i = 0; i < needed; i++) {
                    result.push({
                        id: `empty-${pos}-${i}`,
                        player_id: 'empty',
                        position: pos,
                        name: 'Empty',
                        isEmpty: true
                    });
                }
            }
        });
        return result;
    };

    const isBatterPos = (pos) => ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util'].includes(pos);
    const isPitcherPos = (pos) => ['SP', 'RP', 'P'].includes(pos);
    const isEnabledLeaguePosition = (pos) => {
        if (!ACTIVE_POSITIONS_ORDER.includes(pos)) return true;
        return (parseInt(rosterPositionsConfig[pos], 10) || 0) > 0;
    };

    const getDisplayPositionList = (player) => {
        const rawPositions = player?.position_list
            ? player.position_list.split(',').map(pos => pos.trim()).filter(Boolean)
            : [];

        const enabledPositions = new Set(
            Object.entries(rosterPositionsConfig || {})
                .filter(([, count]) => (parseInt(count, 10) || 0) > 0)
                .map(([pos]) => pos)
        );

        const filtered = rawPositions.filter(pos => enabledPositions.has(pos));
        return filtered.length > 0 ? filtered.join(',') : '-';
    };

    const fullRoster = generateRosterWithEmptySlots(roster, rosterPositionsConfig);

    const batterRoster = fullRoster.filter(p => {
        if (isBatterPos(p.position)) return isEnabledLeaguePosition(p.position);
        if (isPitcherPos(p.position)) return false;
        return p.batter_or_pitcher === 'batter';
    }).sort((a, b) => {
        const orderConfig = { 'C': 1, '1B': 2, '2B': 3, '3B': 4, 'SS': 5, 'CI': 6, 'MI': 7, 'LF': 8, 'CF': 9, 'RF': 10, 'OF': 11, 'Util': 12, 'BN': 20, 'NA': 21 };
        return (orderConfig[a.position] || 99) - (orderConfig[b.position] || 99);
    });

    const pitcherRoster = fullRoster.filter(p => {
        if (isPitcherPos(p.position)) return isEnabledLeaguePosition(p.position);
        if (isBatterPos(p.position)) return false;
        return p.batter_or_pitcher === 'pitcher';
    }).sort((a, b) => {
        const orderConfig = { 'SP': 1, 'RP': 2, 'P': 3, 'BN': 20, 'NA': 21 };
        return (orderConfig[a.position] || 99) - (orderConfig[b.position] || 99);
    });

    const isFantasyPoints = scoringType === 'Head-to-Head Fantasy Points';

    const displayBatterCats = (() => {
        const base = batterStatCategories.length > 0 && !batterStatCategories.some(c => parseStatName(c) === 'AB')
            ? ['At Bats (AB)', ...batterStatCategories]
            : batterStatCategories;
        return isFantasyPoints ? ['Fantasy Points (FP)', ...base] : base;
    })();

    const displayPitcherCats = (() => {
        const base = pitcherStatCategories.length > 0 && !pitcherStatCategories.some(c => parseStatName(c) === 'IP')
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

    const computeCategoryTotals = (players, categories) => {
        const validPlayers = (players || []).filter((p) => {
            if (!p || p.isEmpty || !p.player_id || p.player_id === 'empty') return false;
            const slot = String(p.position || '').toUpperCase();
            return slot !== 'BN' && slot !== 'NA';
        });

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
            
            const statsMap = isPitcher ? (dailyStatsForTotals.pitcher || {}) : (dailyStatsForTotals.batter || {});
            const row = statsMap[p.player_id];
            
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
                // Batting rate stats (must be calculated from totals)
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

                // Pitching rate stats (must be calculated from totals)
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

                // Special stats
                case 'sv+hld': return sums.sv + sums.hld;
                case 'ip': return sums.outs;
                case 'out': return sums.outs;
                case 'outs': return sums.outs;

                // Common counting stats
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
            const abbr = parseStatName(cat);
            const key = abbr.toLowerCase();
            const computed = resolveValue(key);

            return {
                abbr,
                value: formatCategoryTotal(abbr, computed)
            };
        });
    };

    const batterCategoryTotals = computeCategoryTotals(batterRoster, displayBatterCats);
    const pitcherCategoryTotals = computeCategoryTotals(pitcherRoster, displayPitcherCats);



    // 截止日當天還可以交易，過了當天就不行；用台灣日期判斷（和伺服器、資料庫一致）
    const isTradeDeadlinePassed = () => isDeadlinePassed(tradeEndDate);

    // ── 畫面 ────────────────────────────────────────────────────────────
    if (error) {
        return (
            <div className="mx-auto mt-6 max-w-3xl rounded-2xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-6 text-center text-red-700 dark:text-red-300">
                {error}
            </div>
        );
    }

    if (!bootstrapReady) {
        return <PageLoader text="載入陣容中…" />;
    }

    const CARD = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70';
    const pillBase = 'inline-flex items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold tracking-wide transition-colors disabled:cursor-not-allowed';
    const eliminatedNow = isCurrentUserEliminated();
    const startDisabled = isAutoStarting || loading || actionLoading || !selectedDate || Object.keys(rosterPositionsConfig).length === 0;
    const dateIndex = availableDates.indexOf(selectedDate);
    const isTodaySelected = selectedDate === getTodayTW();
    const shownWeekMatchup = (() => {
        if (!weekMatchup) return null;
        const m = !useBoxscore || !weekTodayBox
            ? weekMatchup.matchup
            : applyBoxToMatchups([weekMatchup.matchup], buildTodayDelta(weekTodayBox), weekMatchup.settings)[0];
        // 自己放左邊
        const iAmB = String(m.manager2_id) === String(myManagerId);
        return {
            meName: (iAmB ? m.manager2 : m.manager1).nickname, oppName: (iAmB ? m.manager1 : m.manager2).nickname,
            meScore: (iAmB ? m.score_b : m.score_a) || 0, oppScore: (iAmB ? m.score_a : m.score_b) || 0,
            box_adjusted: !!m.box_adjusted,
        };
    })();

    // 比賽資訊（時間／比分／PPD）
    const renderGameInfo = (player) => {
        const g = player.game_info;
        if (!g) return <span className="text-slate-500 dark:text-slate-500">無賽事</span>;
        if (g.is_postponed) return <span className="font-bold text-red-500">PPD</span>;
        const side = g.is_home ? 'vs' : '@';
        if (g.away_team_score != null && g.home_team_score != null) {
            const mine = g.is_home ? g.home_team_score : g.away_team_score;
            const theirs = g.is_home ? g.away_team_score : g.home_team_score;
            const result = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
            const tone = result === 'W' ? 'text-green-500' : result === 'L' ? 'text-red-500' : 'text-cyan-500';
            return (<><span className={`font-bold ${tone}`}>{mine}:{theirs} {result}</span> {side} {g.opponent}</>);
        }
        const time = new Date(g.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
        return (<span className="font-bold text-sky-700 dark:text-sky-300">{time} {side} {g.opponent}</span>);
    };

    // 一位球員（或空格）一列。桌面：左側守位＋球員資訊固定、右側各項數據對齊表頭；手機：數據在資訊下方可左右捲動。
    // 當天沒有數據時的標示：一軍期間沒上場 → 未上場；二軍期間 → 二軍；其餘 null（照常顯示數字或 -）
    const dayLabelOf = (player, statType) => {
        if (timeWindow !== 'Today' || player.isEmpty) return null;
        const id = String(player.player_id);
        if ((statType === 'pitcher' ? pitcherStats : batterStats)[player.player_id]) return null;
        return dnpIds.has(id) ? '未上場' : minorIds.has(id) ? '二軍' : null;
    };

    const renderPlayerRow = (player, cats, categoryList, statType) => {
        const moveAllowed = isMoveAllowed(player);
        // NA 格（二軍／未註冊球員專用）用紅色底，一眼就能和先發、板凳分開；空的 NA 格也是淡紅色
        const isNaSlot = ['NA', 'MINOR'].includes(String(player.position || '').toUpperCase());
        const slotTone = player.isEmpty
            ? (isNaSlot
                ? 'cursor-pointer border-dashed border-red-400/60 bg-red-500/10 text-red-600 hover:bg-red-500/20 dark:text-red-300'
                : 'cursor-pointer border-dashed border-slate-300 text-slate-400 hover:border-cyan-400 hover:bg-cyan-50 hover:text-cyan-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-cyan-400/60 dark:hover:bg-cyan-500/10 dark:hover:text-cyan-300')
            : isNaSlot
                ? (moveAllowed
                    ? 'cursor-pointer border-red-500/50 bg-red-500/20 text-red-700 dark:text-red-300 hover:bg-red-500/30'
                    : 'cursor-not-allowed border-red-400/40 bg-red-500/10 text-red-600 dark:text-red-300 opacity-60')
            : !moveAllowed
                ? 'cursor-not-allowed border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 text-slate-400 dark:text-slate-500 opacity-60'
                : ['BN', 'IL'].includes(player.position)
                    ? 'cursor-pointer border-slate-300 dark:border-slate-600 bg-slate-200 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600'
                    : 'cursor-pointer border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/25';

        return (
            <div
                key={player.id}
                className={`flex flex-col gap-2 border-b border-slate-100 dark:border-white/5 px-3 py-2.5 last:border-0 sm:flex-row sm:items-center sm:gap-0 ${player.isEmpty ? 'bg-white dark:bg-slate-900' : 'bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80'}`}
            >
                <div className="flex items-center gap-3 bg-inherit sm:sticky sm:left-0 sm:z-[1] sm:w-[23rem] sm:shrink-0 sm:pr-3">
                    <button
                        onClick={() => handleSlotClick(player)}
                        disabled={player.isEmpty ? !isMoveAllowedForDate({ position: player.position }, selectedDate) : !moveAllowed}
                        title={player.isEmpty ? '點擊選擇球員放入此位置' : '點擊移動守位'}
                        className={`flex h-9 w-12 shrink-0 items-center justify-center rounded-lg border text-xs font-black transition-transform active:scale-95 ${slotTone}`}
                    >
                        {player.position}
                    </button>

                    {player.isEmpty ? (
                        <span className="text-sm font-bold italic text-slate-400 dark:text-slate-500">Empty</span>
                    ) : (
                        <>
                            <PlayerAvatar player={player} size="h-10 w-10 sm:h-11 sm:w-11" />
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <button
                                        onClick={() => setSelectedPlayerModal(player)}
                                        className="truncate text-sm font-bold text-slate-900 transition-colors hover:text-cyan-600 dark:text-white dark:hover:text-cyan-300 sm:text-base"
                                    >
                                        {player.name}
                                    </button>
                                    {player.team && (
                                        <span className={`text-xs font-bold ${getTeamColor(player.team)}`}>{getTeamAbbr(player.team)}</span>
                                    )}
                                    {renderStartingBadge(player)}
                                    {renderPlayerBadges(player)}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-slate-700 dark:text-slate-400">
                                    <span>{getDisplayPositionList(player)}</span>
                                    {player.original_name && player.original_name !== player.name && (
                                        <span className="border-l border-slate-300 pl-2 dark:border-slate-600">{player.original_name}</span>
                                    )}
                                    <span className="font-mono">{renderGameInfo(player)}</span>
                                </div>
                            </div>
                        </>
                    )}
                </div>

                {!player.isEmpty && (
                    <div className="overflow-x-auto sm:overflow-visible">
                        <div className="flex">
                            {statsLoading ? (
                                <StatSkeleton count={Math.min(cats.length, 8)} />
                            ) : dayLabelOf(player, statType) ? (
                                <div data-testid={dnpIds.has(String(player.player_id)) ? 'dnp-cell' : 'minor-cell'} className="flex items-center rounded-md bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-500 dark:bg-slate-900/60">{dayLabelOf(player, statType)}</div>
                            ) : cats.map((stat) => {
                                const abbr = parseStatName(stat);
                                const isFp = abbr === 'FP';
                                const isForced = !categoryList.includes(stat);
                                return (
                                    <div key={stat} className="flex w-14 shrink-0 flex-col items-center justify-center py-0.5 sm:w-16 sm:min-w-[2.25rem] sm:shrink">
                                        <span className={`text-[10px] font-bold sm:hidden ${isFp ? 'text-amber-500' : 'text-slate-400 dark:text-slate-500'}`}>{abbr}</span>
                                        <span className={`font-mono text-sm font-bold ${isFp ? 'text-amber-500 dark:text-amber-300' : isForced ? 'text-slate-400 dark:text-slate-500' : 'text-cyan-700 dark:text-cyan-300'}`}>
                                            {formatStat(getPlayerStat(player.player_id, stat, statType), abbr)}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        );
    };

    const renderRosterSection = (title, accent, rows, cats, categoryList, statType, emptyText) => (
        <section>
            <h2 className="mb-3 flex items-center gap-2.5 text-lg font-black tracking-wide text-slate-900 dark:text-white sm:text-xl">
                <span className={`h-5 w-1.5 rounded-full ${accent}`}></span>
                {title}
                <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">
                    {rows.filter((p) => !p.isEmpty).length} 人
                </span>
            </h2>
            <div className={`relative overflow-clip ${CARD} shadow-sm`}>
                {loading && (
                    <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/70 backdrop-blur-sm dark:bg-slate-900/70">
                        <div className="h-10 w-10 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent"></div>
                    </div>
                )}
                <div data-testid="roster-scroll">
                    <div className="sm:w-full">
                        {/* 表頭（桌面）：表格在卡片內捲動，表頭固定在頂端，跟選秀頁一樣 */}
                        <div data-testid="roster-sticky-header" className="hidden border-b border-beige-300 bg-beige-200 px-3 py-2 text-[11px] font-black tracking-wider text-slate-600 dark:border-white/10 dark:bg-slate-800 dark:text-slate-400 sm:sticky sm:top-14 sm:z-[3] sm:flex lg:top-0">
                            <div className="sticky left-0 z-[1] w-[23rem] shrink-0 bg-beige-200 pr-3 dark:bg-slate-800">守位 ／ 球員</div>
                            {cats.map((stat) => {
                                const isFp = parseStatName(stat) === 'FP';
                                const isForced = !categoryList.includes(stat);
                                return (
                                    <div key={stat} className={`w-16 min-w-[2.25rem] shrink text-center ${isFp ? 'text-amber-500' : isForced ? 'opacity-60' : ''}`}>
                                        {parseStatName(stat)}
                                    </div>
                                );
                            })}
                        </div>
                        {rows.length === 0
                            ? <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">{emptyText}</div>
                            : rows.map((player) => renderPlayerRow(player, cats, categoryList, statType))}
                    </div>
                </div>
            </div>
        </section>
    );

    const renderTotals = (label, items, tone) => (
        <div>
            <div className={`mb-1.5 text-[11px] font-black tracking-[0.15em] ${tone}`}>{label}</div>
            <div className="flex gap-1.5 overflow-x-auto pb-1">
                {items.map((item) => (
                    <div key={item.abbr} className="min-w-[3.5rem] shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-center dark:border-white/10 dark:bg-white/5">
                        <div className="text-[10px] font-black tracking-wider text-slate-500 dark:text-slate-400">{item.abbr}</div>
                        {totalsLoading
                            ? <div className="mx-auto mt-1 h-4 w-8 animate-pulse rounded bg-slate-200 dark:bg-white/15" role="status" aria-label="載入中" />
                            : <div className="font-mono text-sm font-black text-slate-900 dark:text-white">{item.value}</div>}
                    </div>
                ))}
            </div>
        </div>
    );

    const modalShell = 'relative w-full rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900';

    // NA／BN 使用量（所選日期的陣容）：x / y。手機版放在頁首卡片裡，桌機版維持在工具列下方（只會渲染其中一處）
    const renderSlotUsage = () => (
        <div className="flex flex-wrap items-center gap-2 max-sm:gap-1.5">
            {[
                            { key: 'NA', label: 'NA', used: roster.filter(p => ['NA', 'MINOR'].includes(String(p.position || '').toUpperCase())).length, limit: getNaLimit(rosterPositionsConfig), tone: 'border-red-400/50 bg-red-500/10 text-red-700 dark:text-red-300' },
                            { key: 'BN', label: 'BN', used: roster.filter(p => p.position === 'BN').length, limit: parseInt(rosterPositionsConfig?.BN, 10) || 0, tone: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-white/15 dark:bg-white/5 dark:text-slate-200' },
                        ].filter(slot => slot.limit > 0).map(slot => (
                            <span key={slot.key} data-testid={`slot-usage-${slot.key}`} className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold max-sm:h-7 max-sm:px-2.5 max-sm:py-0 max-sm:text-[11px] max-sm:leading-none ${slot.tone} ${slot.used > slot.limit ? 'ring-1 ring-red-500' : ''}`}>
                                {slot.label}
                                <span className="font-mono leading-none">{slot.used} / {slot.limit}</span>
                            </span>
                        ))}
        </div>
    );

    return (
        <div className="relative">
            {/* 更新中的遮罩 */}
            {actionLoading && (
                <div className="fixed inset-0 z-[100010] flex items-center justify-center bg-black/40 backdrop-blur-sm">
                    <div className="flex flex-col items-center gap-4">
                        <div className="h-14 w-14 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent"></div>
                        <div className="animate-pulse font-bold tracking-widest text-white">更新陣容中…</div>
                    </div>
                </div>
            )}

            {/* 結果提示（全站共用元件，淺色／深色都適用） */}
            <NoticeToast
                show={!!notification}
                type={notification?.type}
                title={notification?.message}
                subtitle={notification?.subtitle}
                moves={notification?.moves}
                details={notification?.details}
                onClose={() => setNotification(null)}
            />

            <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:py-8 max-sm:space-y-2 max-sm:px-3 max-sm:py-2">
                {archived && (
                    <div data-testid="archived-roster-notice" className="rounded-2xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
                        <b>這是已結束的賽季。</b>只保留最後一天的陣容，其他日期沒有每日陣容明細（戰績、對戰分數、異動都完整保留）。
                    </div>
                )}
                {/* 頁首：淺色米色、深色維持深底 */}
                <div className="relative overflow-hidden rounded-3xl border border-beige-300 bg-beige-100 p-5 text-slate-900 shadow-sm dark:border-slate-800 dark:bg-slate-950 dark:text-white dark:shadow-xl sm:p-7 max-sm:rounded-2xl max-sm:p-3">
                    <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-amber-400/25 blur-3xl dark:bg-cyan-500/20" />
                    <div className="relative flex flex-col gap-4 max-sm:gap-2 sm:flex-row sm:items-end sm:justify-between">
                        <div className="max-sm:hidden">
                            <div className="text-[11px] font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300 max-sm:hidden">ROSTER</div>
                            <h1 className="mt-1 text-2xl font-black tracking-tight sm:text-4xl max-sm:mt-0 max-sm:text-xl">我的陣容</h1>
                            <div className="mt-3 flex flex-wrap items-center gap-2 max-sm:mt-0">
                                <span className="rounded-full border border-beige-300 bg-beige-200 px-3 py-1 font-mono text-xs font-bold dark:border-white/15 dark:bg-white/10 max-sm:hidden">{selectedDate || date}</span>
                                {isTodaySelected && <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-700 dark:border-emerald-400/30 dark:text-emerald-300 max-sm:hidden">今天</span>}
                                {leagueStatus && leagueStatus !== 'unknown' && (
                                    <span className="rounded-full border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-xs font-bold text-cyan-800 dark:border-cyan-400/30 dark:text-cyan-200 max-sm:hidden">{STATUS_LABELS[leagueStatus] || leagueStatus}</span>
                                )}
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 max-sm:gap-1.5">
                            {weekMatchup !== undefined && (
                                <span data-testid="roster-matchup" title={shownWeekMatchup ? `第 ${weekMatchup.week.week_number} 週對戰${shownWeekMatchup.box_adjusted ? '（已加入今天的即時數據）' : '（資料庫比分，每小時更新）'}` : '本週沒有你的對戰'} className="flex max-w-full items-center gap-2 rounded-xl border border-beige-300 bg-beige-200 px-3 py-2 text-xs font-bold text-slate-800 dark:border-white/15 dark:bg-white/10 dark:text-slate-100 max-sm:w-full max-sm:px-2.5 max-sm:py-1.5">
                                    {shownWeekMatchup ? (
                                        <span className="flex min-w-0 flex-col gap-0.5 max-sm:w-full max-sm:flex-row max-sm:items-center max-sm:justify-between max-sm:gap-2">
                                            <span className="flex min-w-0 items-center gap-1.5">
                                                <span className="shrink-0 text-slate-500 dark:text-slate-400">本週對戰 vs</span>
                                                <span className="max-w-[9rem] truncate" title={shownWeekMatchup.oppName}>{shownWeekMatchup.oppName}</span>
                                            </span>
                                            <span className="font-mono text-base leading-tight" data-testid="roster-matchup-score">{shownWeekMatchup.meScore} - {shownWeekMatchup.oppScore}</span>
                                        </span>
) : <span className="text-slate-500 dark:text-slate-400">本週無比賽</span>}
                                </span>
                            )}
                            <div className="flex flex-col gap-1.5 sm:items-end max-sm:w-full max-sm:flex-row max-sm:items-center max-sm:justify-between max-sm:gap-2">
                            {/* IP、Add 是「每週」的額度：永遠是台灣今天所在的那一週（不跟著選到的日期變），在這上面標示是哪一週 */}
                            {weeklyWeek ? (
                                <span data-testid="roster-week-label" className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                    <span className="mr-1.5 rounded-full bg-cyan-500/15 px-2 py-0.5 text-cyan-800 dark:text-cyan-300">本週</span>
                                    第 {weeklyWeek.number} 週・{String(weeklyWeek.start || '').slice(5).replace('-', '/')}–{String(weeklyWeek.end || '').slice(5).replace('-', '/')}
                                </span>
                            ) : weeklyWeek === null ? (
                                <span data-testid="roster-week-label" className="text-[11px] font-bold text-slate-500 dark:text-slate-400">目前不在賽季中（今天沒有對應的週次）</span>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-2">
                            {weeklyWeek && minIPRequired !== null && weeklyIP !== null && (
                                <span className={`rounded-xl px-3 py-2 text-xs font-bold max-sm:px-2.5 max-sm:py-1 ${weeklyIP < minIPRequired ? 'bg-red-600 text-white' : 'border border-beige-300 bg-beige-200 text-slate-800 dark:border-white/15 dark:bg-white/10 dark:text-slate-100'}`} title="這一週的投球局數 / 每週最低要求">
                                    IP <span className="ml-1 font-mono text-sm">{weeklyIP}/{minIPRequired}</span>
                                </span>
                            )}
                            {weeklyWeek && maxAcquisitions !== null && (
                                <span className={`rounded-xl px-3 py-2 text-xs font-bold max-sm:px-2.5 max-sm:py-1 ${weeklyAddCount >= maxAcquisitions ? 'bg-red-600 text-white' : 'border border-beige-300 bg-beige-200 text-slate-800 dark:border-white/15 dark:bg-white/10 dark:text-slate-100'}`} title="這一週的 Add 次數 / 上限">
                                    ADD <span className="ml-1 font-mono text-sm">{weeklyAddCount}/{maxAcquisitions}</span>
                                </span>
                            )}
                            </div>
                            </div>
                        </div>
                    </div>
                    {/* 手機版：本週、第 N 週下面一排——NA／BN 在左、即時數據開關在右 */}
                    {isMobile && (
                        <div className="relative mt-2 flex items-center justify-between gap-2">
                            {renderSlotUsage()}
                            <BoxToggleButton active={useBoxscore} onToggle={() => setUseBoxscore((v) => !v)} loading={statsLoading || totalsLoading} />
                        </div>
                    )}
                </div>

                {/* 即時數據：開關、更新方式（依爬取頻率主動重抓）、上次更新時間 */}
                <BoxModeBar externalToggle active={useBoxscore} onToggle={() => setUseBoxscore((v) => !v)} status={boxRtStatus} lastAt={boxLastAt} intervalSec={boxIntervalSec} phase={boxPhase} loading={statsLoading || totalsLoading} />

                {/* 工具列：日期、數據區間、功能按鈕 */}
                <div className={`${CARD} flex flex-col gap-3 p-3 shadow-sm sm:p-4 lg:flex-row lg:items-center lg:justify-between max-sm:gap-2 max-sm:p-2`}>
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 max-sm:flex-nowrap max-sm:justify-between">
                        {/* 日期選擇 */}
                        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-white/10 dark:bg-slate-800/80">
                            <button
                                onClick={() => {
                                    const currentIndex = availableDates.indexOf(selectedDate);
                                    if (currentIndex > 0) {
                                        setSelectedDate(availableDates[currentIndex - 1]);
                                    }
                                }}
                                disabled={!selectedDate || dateIndex === 0}
                                className="rounded-lg p-1.5 text-slate-600 transition-colors hover:bg-slate-200 disabled:cursor-not-allowed disabled:text-slate-300 dark:text-slate-300 dark:hover:bg-white/10 dark:disabled:text-slate-600"
                                title="前一天"
                            >
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                            </button>

                            <div className="relative">
                                <button
                                    onClick={() => {
                                        if (!showDatePicker) {
                                            let initDate = new Date();
                                            if (selectedDate) {
                                                const [y, m, d] = selectedDate.split('-').map(Number);
                                                initDate = new Date(y, m - 1, d);
                                            }
                                            setViewDate(initDate);
                                        }
                                        setShowDatePicker(!showDatePicker);
                                    }}
                                    className="group flex cursor-pointer items-center gap-2 rounded-lg px-3 py-1 transition-colors hover:bg-slate-200 dark:hover:bg-white/10"
                                >
                                    <svg className="h-4 w-4 text-cyan-600 dark:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                    </svg>
                                    <span className="min-w-[88px] whitespace-nowrap text-center font-mono text-xs font-bold text-slate-900 dark:text-white sm:min-w-[100px] sm:text-sm max-sm:min-w-0">
                                        {selectedDate || date}
                                    </span>
                                    {isTodaySelected && (
                                        <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-300">今天</span>
                                    )}
                                </button>

                                {showDatePicker && (
                                    <>
                                        <div className="fixed inset-0 z-[890]" onClick={() => setShowDatePicker(false)} />
                                        <div className="absolute left-1/2 top-full z-[900] mt-2 w-[280px] -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-white/10 dark:bg-slate-900">
                                            <div className="mb-4 flex items-center justify-between">
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        const newDate = new Date(viewDate);
                                                        newDate.setMonth(newDate.getMonth() - 1);
                                                        setViewDate(newDate);
                                                    }}
                                                    className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                                                >
                                                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                                                </button>
                                                <span className="text-sm font-bold text-slate-900 dark:text-white">
                                                    {viewDate.toLocaleString('zh-TW', { year: 'numeric', month: 'long' })}
                                                </span>
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        const newDate = new Date(viewDate);
                                                        newDate.setMonth(newDate.getMonth() + 1);
                                                        setViewDate(newDate);
                                                    }}
                                                    className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                                                >
                                                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                                </button>
                                            </div>

                                            <div className="mb-2 grid grid-cols-7">
                                                {['日', '一', '二', '三', '四', '五', '六'].map((d) => (
                                                    <div key={d} className="text-center text-xs font-bold text-slate-400 dark:text-slate-500">{d}</div>
                                                ))}
                                            </div>

                                            <div className="grid grid-cols-7 gap-1">
                                                {Array.from({ length: new Date(viewDate.getFullYear(), viewDate.getMonth(), 1).getDay() }).map((_, i) => (
                                                    <div key={`empty-${i}`} />
                                                ))}

                                                {Array.from({ length: new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate() }).map((_, i) => {
                                                    const day = i + 1;
                                                    const dateStr = `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                                                    const isAvailable = availableDates.includes(dateStr);
                                                    const isSelected = selectedDate === dateStr;
                                                    const isToday = dateStr === getTodayTW();

                                                    return (
                                                        <button
                                                            key={dateStr}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (isAvailable) {
                                                                    setSelectedDate(dateStr);
                                                                    setShowDatePicker(false);
                                                                }
                                                            }}
                                                            disabled={!isAvailable}
                                                            className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all
                                                                ${isSelected ? 'scale-110 bg-cyan-500 text-slate-950 shadow-lg' : ''}
                                                                ${!isSelected && isToday ? 'border border-emerald-500 text-emerald-600 dark:text-emerald-400' : ''}
                                                                ${!isSelected && !isToday && isAvailable ? 'text-slate-700 hover:bg-cyan-500/15 dark:text-slate-300' : ''}
                                                                ${!isAvailable ? 'cursor-not-allowed text-slate-300 opacity-50 dark:text-slate-700' : ''}
                                                            `}
                                                        >
                                                            {day}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    </>
                                )}
                            </div>

                            <button
                                onClick={() => {
                                    const currentIndex = availableDates.indexOf(selectedDate);
                                    if (currentIndex < availableDates.length - 1) {
                                        setSelectedDate(availableDates[currentIndex + 1]);
                                    }
                                }}
                                disabled={!selectedDate || dateIndex === availableDates.length - 1}
                                className="rounded-lg p-1.5 text-slate-600 transition-colors hover:bg-slate-200 disabled:cursor-not-allowed disabled:text-slate-300 dark:text-slate-300 dark:hover:bg-white/10 dark:disabled:text-slate-600"
                                title="後一天"
                            >
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                            </button>
                        </div>

                        {/* 數據區間 */}
                        <label className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                            <span className="max-sm:hidden">數據區間</span>
                            <Dropdown
                                value={timeWindow}
                                onChange={(e) => setTimeWindow(e.target.value)}
                                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 dark:border-white/10 dark:bg-slate-800 dark:text-white"
                            >
                                {Object.entries(WINDOW_LABELS).map(([value, label]) => (
                                    <option key={value} value={value}>{label}</option>
                                ))}
                            </Dropdown>
                        </label>

                    </div>

                    <div className="flex flex-wrap items-center gap-2 max-sm:-mx-0.5 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-0.5 max-sm:pb-0.5 max-sm:[&>button]:shrink-0 max-sm:[&>button]:whitespace-nowrap max-sm:[scrollbar-width:none]">
                        {!isTradeDeadlinePassed() && (
                            <button
                                onClick={() => !eliminatedNow && setShowMyTradesModal(true)}
                                disabled={eliminatedNow}
                                className={`${pillBase} ${eliminatedNow ? 'border-rose-500/10 bg-rose-500/5 text-rose-500/50' : 'border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'}`}
                            >
                                交易
                                {pendingTradeCount > 0 && (
                                    <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">{pendingTradeCount}</span>
                                )}
                            </button>
                        )}
                        <button
                            onClick={() => !eliminatedNow && setShowWaiverModal(true)}
                            disabled={eliminatedNow}
                            className={`${pillBase} ${eliminatedNow ? 'border-amber-500/10 bg-amber-500/5 text-amber-500/50' : 'border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'}`}
                        >
                            Waiver
                        </button>
                        <button
                            onClick={() => handleStartActive('today')}
                            disabled={startDisabled}
                            className={`${pillBase} ${startDisabled ? 'border-slate-300 bg-slate-100 text-slate-400 dark:border-white/10 dark:bg-white/5 dark:text-slate-500' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'}`}
                        >
                            {isAutoStarting ? '設定中…' : '排出今日最佳陣容'}
                        </button>
                        <button
                            onClick={() => setShowLegendModal(true)}
                            className={`${pillBase} border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10`}
                        >
                            圖例
                        </button>
                        <button
                            onClick={() => setShowInfoModal(true)}
                            className={`${pillBase} border-slate-300 bg-white text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10`}
                        >
                            守位規則
                        </button>
                    </div>
                </div>

                {!isMobile && renderSlotUsage()}

                {/* 當天各項數據合計（依所選日期，與數據區間無關） */}
                <div className={`${CARD} space-y-3 p-3 shadow-sm sm:p-4`}>
                    {renderTotals('打者合計', batterCategoryTotals, 'text-cyan-600 dark:text-cyan-300')}
                    {renderTotals('投手合計', pitcherCategoryTotals, 'text-orange-600 dark:text-orange-300')}
                </div>

                {renderRosterSection('打者陣容', 'bg-cyan-500', batterRoster, displayBatterCats, batterStatCategories, 'batter', '目前沒有打者')}
                {renderRosterSection('投手陣容', 'bg-orange-500', pitcherRoster, displayPitcherCats, pitcherStatCategories, 'pitcher', '目前沒有投手')}

                <LegendModal isOpen={showLegendModal} onClose={() => setShowLegendModal(false)} batterStats={batterStatCategories} pitcherStats={pitcherStatCategories} />

                {showInfoModal && (
                    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={() => setShowInfoModal(false)}>
                        <div className={`${modalShell} flex max-h-[85vh] max-w-2xl flex-col`} onClick={(e) => e.stopPropagation()}>
                            <div className="flex flex-shrink-0 items-center justify-between border-b border-slate-200 p-5 dark:border-white/10">
                                <h3 className="text-lg font-black text-slate-900 dark:text-white sm:text-xl">守位資格規則</h3>
                                <button onClick={() => setShowInfoModal(false)} aria-label="關閉" className="text-slate-400 transition-colors hover:text-slate-700 dark:hover:text-white">
                                    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                </button>
                            </div>

                            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
                                    <h4 className="mb-2 flex items-center gap-2 font-black text-slate-900 dark:text-white"><span className="h-2 w-2 rounded-full bg-emerald-400"></span>打者守位資格</h4>
                                    <p>球員要在某個守位出賽 <b className="text-emerald-600 dark:text-emerald-300">8 場（含）以上</b>，才有該守位的資格。</p>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
                                    <h4 className="mb-2 flex items-center gap-2 font-black text-slate-900 dark:text-white"><span className="h-2 w-2 rounded-full bg-orange-400"></span>投手守位資格</h4>
                                    <p><b className="text-orange-600 dark:text-orange-300">SP（先發投手）：</b>要有 <b>3 場（含）以上</b>先發登板。</p>
                                    <p className="mt-1"><b className="text-orange-600 dark:text-orange-300">RP（後援投手）：</b>要有 <b>5 場（含）以上</b>後援登板。</p>
                                </div>
                                <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-4 dark:border-cyan-500/20 dark:bg-cyan-500/10">
                                    <h4 className="mb-2 flex items-center gap-2 font-black text-slate-900 dark:text-white"><span className="h-2 w-2 rounded-full bg-cyan-400"></span>資料範圍</h4>
                                    <p>守位資格依 <b>2026 與 2027</b> 球季的<b>例行賽</b>數據計算（兩個球季取聯集，不含春訓）。</p>
                                    <p className="mt-1"><b>一軍、二軍</b>的例行賽出賽都會計入。</p>
                                </div>
                            </div>

                            <div className="flex flex-shrink-0 justify-end border-t border-slate-200 p-4 dark:border-white/10">
                                <button onClick={() => setShowInfoModal(false)} className="rounded-xl bg-cyan-500 px-6 py-2 text-sm font-bold text-slate-950 transition-colors hover:bg-cyan-400">知道了</button>
                            </div>
                        </div>
                    </div>
                )}

                <SlotPickerModal
                    isOpen={!!slotPickerPos}
                    onClose={() => setSlotPickerPos(null)}
                    position={slotPickerPos}
                    roster={fullRoster}
                    rosterPositionsConfig={rosterPositionsConfig}
                    foreignerActiveLimit={foreignerActiveLimit}
                    gameDayLabel={isTodaySelected ? '今天' : (selectedDate || '當天')}
                    onPick={(candidate) => handleMovePlayer(slotPickerPos, null, candidate)}
                />

                <MoveModal
                    isOpen={showMoveModal}
                    onClose={() => setShowMoveModal(false)}
                    player={playerToMove}
                    roster={fullRoster}
                    batterStats={moveSeasonStats?.batter || {}}
                    pitcherStats={moveSeasonStats?.pitcher || {}}
                    batterStatCategories={batterStatCategories}
                    pitcherStatCategories={pitcherStatCategories}
                    rosterPositionsConfig={rosterPositionsConfig}
                    foreignerActiveLimit={foreignerActiveLimit}
                    gameDayLabel={isTodaySelected ? '今天' : (selectedDate || '當天')}
                    statsLabel="2027 球季"
                    onMove={handleMovePlayer}
                />

                <MyTradesModal
                    isOpen={showMyTradesModal}
                    onClose={() => setShowMyTradesModal(false)}
                    leagueId={leagueId}
                    managerId={myManagerId}
                />

                <PlayerDetailModal
                    isOpen={!!selectedPlayerModal}
                    onClose={() => setSelectedPlayerModal(null)}
                    player={selectedPlayerModal ? { ...selectedPlayerModal, roster_percentage: rosterPercentageMap[selectedPlayerModal.player_id] ?? 0 } : null}
                    leagueId={leagueId}
                    // Transaction Props (for Drop button)
                    myManagerId={myManagerId}
                    ownership={selectedPlayerModal ? { manager_id: myManagerId, status: 'on team' } : null}
                    leagueStatus={leagueStatus}
                    tradeEndDate={tradeEndDate}
                    seasonYear={seasonYear}
                    statusDate={selectedDate || getTodayTW()}
                    isPlayerLocked={selectedPlayerModal ? activeTradePlayerIds.has(selectedPlayerModal.player_id) : false}
                    isDropLockedByGameStart={selectedPlayerModal ? isDropLockedByGameStart(selectedPlayerModal) : false}
                    isManagerEliminated={eliminatedNow}
                    onDrop={(player) => handleDropPlayer(player)}
                    // Watch Props
                    isWatched={selectedPlayerModal ? watchedPlayerIds.has(selectedPlayerModal.player_id) : false}
                    onToggleWatch={handleToggleWatch}
                />

                {/* Drop 確認 */}
                {showConfirmDrop && playerToDrop && (
                    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
                        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowConfirmDrop(false)} />
                        <div className={`${modalShell} max-w-md p-6`}>
                            <h3 className="mb-3 text-lg font-black text-slate-900 dark:text-white">確認 Drop</h3>
                            <p className="mb-6 text-slate-600 dark:text-slate-300">
                                確定要 Drop <span className="font-bold text-red-500">{playerToDrop.name}</span> 嗎？
                            </p>
                            <div className="flex justify-end gap-3">
                                <button
                                    onClick={() => setShowConfirmDrop(false)}
                                    className="rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10"
                                >
                                    取消
                                </button>
                                <button
                                    onClick={confirmDropPlayer}
                                    disabled={isDropping}
                                    className="rounded-xl bg-red-600 px-4 py-2 font-bold text-white transition-colors hover:bg-red-500 disabled:opacity-50"
                                >
                                    {isDropping ? 'Dropping…' : 'Drop'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <WaiverModal
                isOpen={showWaiverModal}
                onClose={() => setShowWaiverModal(false)}
                leagueId={leagueId}
                managerId={myManagerId}
            />
        </div>
    );
}
