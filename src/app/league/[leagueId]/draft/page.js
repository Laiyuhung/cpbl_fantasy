'use client';

import DragScroll from '@/components/DragScroll';
import Dropdown from '@/components/Dropdown'
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import LegendModal from '../../../../components/LegendModal';
import PageLoader from '@/components/PageLoader';
import PlayerAvatar from '@/components/PlayerAvatar';
import DraftResults from '@/components/draft/DraftResults';
import TeamRankings from '@/components/draft/TeamRankings';
import ScrollStrip from '@/components/ScrollStrip';
import { DRAFT_STAT_WINDOW } from '@/lib/shared/draftConfig';
import { formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';
import { STATUS_LABELS } from '@/components/leagueForm/labels';
import supabase from '@/lib/client/supabase';
import { useMaintenanceStatus } from '../../../../hooks/useMaintenanceStatus';
import { isNaSlotLabel } from '@/lib/shared/rosterSlots';
import { notify } from '@/lib/client/notice';
import { isForeigner } from '@/lib/shared/playerStatus'

// ── 版面小元件與常數（只管外觀）────────────────────────────────────────
const TEAM_ABBR = { '統一獅': 'UL', '富邦悍將': 'FG', '樂天桃猿': 'RM', '中信兄弟': 'B', '味全龍': 'W', '台鋼雄鷹': 'TSG' };
const TEAM_TONE = {
    '統一獅': 'text-orange-600 dark:text-orange-400 border-orange-500/40',
    '富邦悍將': 'text-blue-600 dark:text-blue-400 border-blue-500/40',
    '樂天桃猿': 'text-rose-600 dark:text-rose-400 border-rose-500/40',
    '中信兄弟': 'text-yellow-600 dark:text-yellow-400 border-yellow-500/40',
    '味全龍': 'text-red-600 dark:text-red-400 border-red-500/40',
    '台鋼雄鷹': 'text-green-600 dark:text-green-400 border-green-500/40',
};
const getTeamAbbr = (team) => TEAM_ABBR[team] || team?.substring(0, 2) || 'FA';
const getTeamColor = (team) => TEAM_TONE[team] || (!team ? 'text-lime-500 dark:text-lime-400 border-transparent' : null) || 'text-slate-500 dark:text-slate-400 border-beige-400 dark:border-slate-600';

const CARD = 'rounded-2xl border border-beige-300/70 dark:border-white/10 bg-beige-100 dark:bg-slate-900/70 shadow-[0_1px_3px_rgba(120,90,40,0.10),0_10px_28px_-14px_rgba(120,90,40,0.28)] dark:shadow-sm';
const SELECT_CLS = 'rounded-lg border border-beige-400 dark:border-white/10 bg-beige-100 dark:bg-slate-800/80 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/30 shrink-0';
const ICON_BTN = 'flex items-center justify-center rounded-lg border border-beige-400 dark:border-white/10 bg-beige-100 dark:bg-white/5 text-slate-500 dark:text-slate-300 hover:bg-beige-200 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white transition-colors';
const PRIMARY_BTN_CLS = 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold shadow-sm shadow-cyan-500/20 transition-colors';
const DISABLED_BTN_CLS = 'bg-beige-300/70 dark:bg-white/5 text-slate-400 dark:text-slate-600 cursor-not-allowed';

function TeamChip({ team, className = '' }) {
    return (
        <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-bold leading-none ${getTeamColor(team)} ${className}`}>
            {getTeamAbbr(team)}
        </span>
    );
}

function ForeignChip({ className = '' }) {
    return (
        <span title="外籍球員" className={`inline-flex items-center rounded border border-cyan-500/30 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold leading-none text-cyan-600 dark:text-cyan-300 ${className}`}>F</span>
    );
}

const isForeignPlayer = (p) => isForeigner(p);

const formatTime = (seconds) => {
    if (seconds >= 86400) return `${Math.floor(seconds / 86400)}天 ${Math.floor((seconds % 86400) / 3600)}時`;
    if (seconds >= 3600) return `${Math.floor(seconds / 3600)}時 ${Math.floor((seconds % 3600) / 60)}分`;
    if (seconds >= 60) return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    return seconds;
};

export default function DraftPage() {
    const params = useParams();
    const leagueId = params.leagueId;
    const router = useRouter();

    // Check maintenance status - automatically redirects non-admins
    const { isUnderMaintenance, loading: maintenanceLoading } = useMaintenanceStatus(true);

    const [loading, setLoading] = useState(true);
    const [draftState, setDraftState] = useState(null);
    const [players, setPlayers] = useState([]);
    const [myManagerId, setMyManagerId] = useState(null);
    const [timeLeft, setTimeLeft] = useState(0);
    const [searchTerm, setSearchTerm] = useState('');
    const [pickingId, setPickingId] = useState(null);
    const [pickSubmitting, setPickSubmitting] = useState(false);

    // UI States
    const [showLegend, setShowLegend] = useState(false);

    // Filters & Sorting
    const [filterType, setFilterType] = useState('batter');
    const [filterPos, setFilterPos] = useState('All');
    const [filterTeam, setFilterTeam] = useState('All');
    const [filterIdentity, setFilterIdentity] = useState('All');
    const [sortConfig, setSortConfig] = useState({ key: 'rank', direction: 'asc' });

    // Data Resources
    const [rosterPositions, setRosterPositions] = useState({});
    const prevPickIdRef = useRef(null);
    // 以 Realtime 推送為主：訂閱成功後，狀態與 draft/state 都靠推送更新（選人、換下一位、狀態改變都會推），
    // 輪詢只剩 60 秒一次的安全網；推送斷線就恢復成 5 秒輪詢。切回前景時也會立刻補抓一次。
    const realtimeLiveRef = useRef(false);
    const refetchRef = useRef(null);
    const POLL_MS = () => (realtimeLiveRef.current ? 60000 : 5000);
    // 最近一次「確認過狀態」的時間（抓過 draft/state、或收到狀態推送）；安全網是「距離上次確認超過 60 秒」才補查，不是固定每 60 秒一次
    const lastConfirmRef = useRef(0);
    const [members, setMembers] = useState([]);
    const [onlineIds, setOnlineIds] = useState(() => new Set());
    const [showTabMenu, setShowTabMenu] = useState(false); // 手機：右上角的分頁選單
    const [showPresence, setShowPresence] = useState(false); // 手機：展開看每個人是否在線上
    // 數據區間（球員清單的數據與排名都依它計算）
    const [statWindow, setStatWindow] = useState(DRAFT_STAT_WINDOW);
    const [statsLoading, setStatsLoading] = useState(false);
    // 我與系統的連線狀況：Realtime 推送、最近一次同步（時間、延遲）、瀏覽器是否有網路
    const [rtStatus, setRtStatus] = useState('connecting');
    const [sync, setSync] = useState({ at: null, ms: null, ok: true });
    const [browserOnline, setBrowserOnline] = useState(true);
    // 選秀結果（所有順位，含還沒選的）
    const [allPicks, setAllPicks] = useState([]);
    const [allPositions, setAllPositions] = useState({});
    const [picksLoading, setPicksLoading] = useState(false);

    // Stats State
    const [playerStats, setPlayerStats] = useState({});
    const [batterStatCategories, setBatterStatCategories] = useState([]);
    const [pitcherStatCategories, setPitcherStatCategories] = useState([]);
    const [playerRankings, setPlayerRankings] = useState({}); // playerId -> rank

    // Queue State
    const [queue, setQueue] = useState([]);
    const [queuingIds, setQueuingIds] = useState(new Set()); // Track IDs being added/removed
    const [activeTab, setActiveTab] = useState('team'); // 'team', 'queue', 'roster'

    // Sidebar State
    const [sidebarTab, setSidebarTab] = useState('history'); // 'history' (recent), 'future' (upcoming)
    const [isSidebarHistoryOpen, setSidebarHistoryOpen] = useState(true);
    const [isSidebarTeamOpen, setSidebarTeamOpen] = useState(true);

    // League Rosters State (Opponent View)
    const [draftRosterAssignments, setDraftRosterAssignments] = useState([]);
    const [mainTab, setMainTab] = useState('players');

    // Foreigner Limit
    const [foreignerLimit, setForeignerLimit] = useState(null);

    const [viewingManagerId, setViewingManagerId] = useState(null);
    const [viewingRosterAssignments, setViewingRosterAssignments] = useState([]);
    const [viewingLoading, setViewingLoading] = useState(false);

    // League Status Gate
    const [leagueStatus, setLeagueStatus] = useState(null);

    // 球員清單一次只畫一部分（按「顯示更多」再加），手機版與桌面版畫不同的版面
    const [visibleCount, setVisibleCount] = useState(60);
    const [isMobile, setIsMobile] = useState(false);
    useEffect(() => {
        const mq = window.matchMedia('(max-width: 639px)');
        const update = () => setIsMobile(mq.matches);
        update();
        mq.addEventListener('change', update);
        return () => mq.removeEventListener('change', update);
    }, []);

    // Fetch Manager ID
    useEffect(() => {
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const userId = cookie?.split('=')[1];
        if (userId) setMyManagerId(userId);
    }, []);

    // Poll League Status
    useEffect(() => {
        // Stop polling if under maintenance
        if (isUnderMaintenance) {
            return;
        }

        let active = true;
        let closed = false; // 狀態已經不是選秀前／選秀中：選秀室鎖住了，不需要再問
        const checkStatus = async () => {
            // 分頁在背景（切到別的分頁、手機鎖屏）就不打 API，切回來時由 visibilitychange 補抓
            const freshByPush = realtimeLiveRef.current && Date.now() - lastConfirmRef.current < 60000;
            if (!document.hidden && !freshByPush) {
                try {
                    const res = await fetch(`/api/league/${leagueId}`);
                    const data = await res.json();
                    if (active && data.success && data.status) {
                        lastConfirmRef.current = Date.now();
                        setLeagueStatus(data.status);
                        if (data.status !== 'pre-draft' && data.status !== 'drafting now') closed = true;
                    }
                } catch (e) { console.error(e); }
            }
            if (active && !closed) setTimeout(checkStatus, POLL_MS());
        };
        checkStatus();
        return () => { active = false; };
    }, [leagueId, isUnderMaintenance]);

    // Filter Reset Logic
    useEffect(() => {
        setFilterPos('All');
    }, [filterType]);

    useEffect(() => {
        setVisibleCount(60);
    }, [searchTerm, filterType, filterPos, filterTeam, filterIdentity, sortConfig]);

    // Fetch Queue (No Polling - Event Based)
    useEffect(() => {
        if (!myManagerId) return;

        const fetchQueue = async () => {
            try {
                const res = await fetch(`/api/league/${leagueId}/draft/queue?managerId=${myManagerId}`);
                const data = await res.json();
                if (data.success) {
                    setQueue(data.queue || []);
                }
            } catch (e) {
                console.error(e);
            }
        };

        fetchQueue();
    }, [leagueId, myManagerId]);

    // Fetch Draft Roster Assignments (On Load & Pick Change)
    useEffect(() => {
        if (!myManagerId) return;

        const fetchAssignments = async () => {
            try {
                const res = await fetch(`/api/league/${leagueId}/draft/roster?manager_id=${myManagerId}`);
                const data = await res.json();
                if (data.success) {
                    setDraftRosterAssignments(data.assignments || []);
                }
            } catch (e) {
                console.error(e);
            }
        };

        fetchAssignments();
    }, [leagueId, myManagerId, draftState?.picks?.length]);

    // Fetch Viewing Roster Assignments
    useEffect(() => {
        if (mainTab !== 'league_rosters') return;

        if (!viewingManagerId && members.length > 0 && myManagerId) {
            // Default to first member who is NOT me, or just first member
            // 手機版沒有「我的陣容」分頁，進聯盟陣容時預設看自己；桌機維持預設看別人
            const isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches;
            const other = isMobile ? members.find(m => m.manager_id === myManagerId) : members.find(m => m.manager_id !== myManagerId);
            if (other) setViewingManagerId(other.manager_id);
            else if (members.length > 0) setViewingManagerId(members[0].manager_id);
        }

        if (!viewingManagerId) return;

        const fetchAssignments = async () => {
            setViewingLoading(true);
            setViewingRosterAssignments([]); // Clear previous data
            try {
                const res = await fetch(`/api/league/${leagueId}/draft/roster?manager_id=${viewingManagerId}`);
                const data = await res.json();
                if (data.success) {
                    setViewingRosterAssignments(data.assignments || []);
                }
            } catch (err) {
                console.error(err);
            } finally {
                setViewingLoading(false);
            }
        };
        fetchAssignments();
    }, [leagueId, viewingManagerId, members, myManagerId, mainTab, draftState?.picks?.length]);

    const handleAddToQueue = async (player) => {
        setQueuingIds(prev => new Set(prev).add(player.player_id));
        try {
            const res = await fetch(`/api/league/${leagueId}/draft/queue`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ managerId: myManagerId, playerId: player.player_id })
            });
            const data = await res.json();
            if (data.success) {
                const qRes = await fetch(`/api/league/${leagueId}/draft/queue?managerId=${myManagerId}`);
                const qData = await qRes.json();
                if (qData.success) setQueue(qData.queue);
            } else {
                notify({ type: 'error', title: '加入願望清單失敗' });
            }
        } catch (e) {
            console.error(e);
        } finally {
            setQueuingIds(prev => {
                const newSet = new Set(prev);
                newSet.delete(player.player_id);
                return newSet;
            });
        }
    };

    const handleRemoveFromQueue = async (queueId) => {
        const item = queue.find(q => q.queue_id === queueId);
        const pid = item?.player_id;
        if (pid) setQueuingIds(prev => new Set(prev).add(pid));

        try {
            await fetch(`/api/league/${leagueId}/draft/queue`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ queueId })
            });
            setQueue(prev => prev.filter(i => i.queue_id !== queueId));
        } catch (e) {
            console.error(e);
        } finally {
            if (pid) setQueuingIds(prev => {
                const newSet = new Set(prev);
                newSet.delete(pid);
                return newSet;
            });
        }
    };

    const handleReorderQueue = async (index, direction) => {
        if (direction === 'up' && index === 0) return;
        if (direction === 'down' && index === queue.length - 1) return;

        const newQueue = [...queue];
        const swapIndex = direction === 'up' ? index - 1 : index + 1;
        [newQueue[index], newQueue[swapIndex]] = [newQueue[swapIndex], newQueue[index]];

        // Update Ranks locally
        const updatedRanking = newQueue.map((item, i) => ({ ...item, rank_order: i + 1 }));
        setQueue(updatedRanking);

        try {
            const payload = updatedRanking.map(item => ({ queue_id: item.queue_id, rank_order: item.rank_order }));
            await fetch(`/api/league/${leagueId}/draft/queue`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ items: payload })
            });
        } catch (e) { console.error('Reorder failed', e); }
    };

    const isQueued = (playerId) => queue.some(q => q.player_id === playerId);

    // Auto-remove taken players from Queue
    useEffect(() => {
        if (!queue.length || !draftState?.picks) return;

        const takenSet = new Set(draftState.picks.map(p => p.player_id).filter(Boolean));
        // Find queue items that are now taken
        const toRemove = queue.filter(q => takenSet.has(q.player_id));

        if (toRemove.length > 0) {
            // Optimistic update locally to remove them immediately from UI
            const newQueue = queue.filter(q => !takenSet.has(q.player_id));
            setQueue(newQueue);

            // API cleanup (silent, no blocking)
            // We use a separate async operation for each because the API is designed for single delete usually
            // but we could also implement bulk delete if needed. For now simple loop is fine.
            toRemove.forEach(item => {
                fetch(`/api/league/${leagueId}/draft/queue`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ queueId: item.queue_id })
                }).catch(e => console.error('Silent queue cleanup failed', e));
            });
        }
    }, [draftState?.picks, queue, leagueId]);

    const getAssignedPlayer = (slot) => {
        return draftRosterAssignments.find(a => a.roster_slot === slot);
    };

    const isPlayerAssigned = (playerId) => {
        return draftRosterAssignments.some(a => a.player_id === playerId);
    };

    // Poll Draft State (Smart Polling) — only when league status is 'drafting now'
    useEffect(() => {
        // Stop polling if under maintenance
        if (isUnderMaintenance) {
            return;
        }

        if (leagueStatus !== 'drafting now') return;

        let active = true;
        let timeoutId;

        const fetchState = async () => {
            let shouldContinue = true;
            try {
                // 分頁在背景就先不抓（切回前景時 visibilitychange 會立刻補抓一次）
                if (document.hidden) return;
                const t0 = performance.now();
                const res = await fetch(`/api/league/${leagueId}/draft/state`);
                if (!active) return; // Ignore if unmounted during fetch

                const data = await res.json();
                setSync({ at: Date.now(), ms: Math.round(performance.now() - t0), ok: res.ok });
                if (res.ok) lastConfirmRef.current = Date.now();
                setDraftState(data);

                // Stop polling if draft is complete (but NOT if pre-draft)
                const isComplete = data.status === 'complete' || data.status === 'completed';
                if (isComplete || (data.status !== 'pre-draft' && !data.currentPick && (!data.nextPicks || data.nextPicks.length === 0))) {
                    shouldContinue = false;
                    // Ensure status shows complete if implicit
                    if (!isComplete) {
                        setDraftState(prev => ({ ...prev, status: 'completed' }));
                    }
                }

                // Sync Time
                if (data.serverTime) {
                    const now = new Date(data.serverTime).getTime();
                    let diff = 0;
                    let logCalc = false;

                    // Check if pick changed or first load
                    const currentId = data.currentPick?.pick_id;
                    if (currentId !== prevPickIdRef.current) {
                        logCalc = true;
                        prevPickIdRef.current = currentId;
                    }

                    if (data.status === 'pre-draft' && data.startTime) {
                        const start = new Date(data.startTime).getTime();
                        diff = Math.floor((start - now) / 1000);
                        if (logCalc) {
                            console.log('%c[Timer Calc] Pre-Draft', 'color: cyan; font-weight: bold;', {
                                serverTime: data.serverTime,
                                startTime: data.startTime,
                                calculation: `${new Date(data.startTime).toLocaleTimeString()} - ${new Date(data.serverTime).toLocaleTimeString()}`,
                                secondsRemaining: diff
                            });
                        }
                        // Smooth Update
                        setTimeLeft(prev => {
                            const newTime = diff > 0 ? diff : 0;
                            if (Math.abs(prev - newTime) <= 2 && prev > 0) return prev;
                            return newTime;
                        });
                    } else if (data.currentPick?.deadline) {
                        const deadline = new Date(data.currentPick.deadline).getTime();
                        diff = Math.floor((deadline - now) / 1000);

                        if (logCalc || !prevPickIdRef.current) {
                            console.log('%c[Timer Calc] Active Pick', 'color: lime; font-weight: bold;', {
                                pickInfo: `Pick ${data.currentPick.pick_number} (Rd ${data.currentPick.round_number})`,
                                nowTime: data.serverTime,
                                deadline: data.currentPick.deadline,
                                diff: `${diff} s`
                            });
                        }

                        setTimeLeft(prev => {
                            const newTime = diff > 0 ? diff : 0;
                            if (prev === -1 && newTime === 0) return -1;
                            if (Math.abs(prev - newTime) <= 2 && prev > 0) return prev;
                            return newTime;
                        });

                    } else {
                        if (logCalc) console.log('[Timer Calc] No active timer', { status: data.status });
                    }
                }
            } catch (e) {
                console.error(e);
                setSync(prev => ({ ...prev, ok: false }));
            } finally {
                if (active && shouldContinue) {
                    timeoutId = setTimeout(fetchState, POLL_MS());
                }
            }
        };

        // 讓即時推送可以「立刻」重抓一次狀態
        refetchRef.current = () => {
            if (!active) return;
            clearTimeout(timeoutId);
            fetchState();
        };
        fetchState();
        return () => {
            active = false;
            refetchRef.current = null;
            clearTimeout(timeoutId);
        };
    }, [leagueId, router, leagueStatus, isUnderMaintenance]);

    // 選秀室已鎖住（狀態不是選秀前／選秀中）：不再需要 Realtime 連線與輪詢
    const draftClosed = leagueStatus !== null && leagueStatus !== 'pre-draft' && leagueStatus !== 'drafting now';

    // 即時推送（Supabase Realtime / WebSocket）：選人、換下一位的時限、開始選秀都會推過來，
    // 收到就立刻重抓狀態；斷線時輪詢（5 秒）會接手，分頁切回前景時也補抓一次。
    useEffect(() => {
        if (!leagueId || isUnderMaintenance || draftClosed) return;
        let debounce;
        const onChange = () => {
            realtimeLiveRef.current = true;
            clearTimeout(debounce);
            debounce = setTimeout(() => refetchRef.current?.(), 120);
        };
        // 上線狀態：用 Realtime Presence，key 是自己的 manager_id（同一人開多個分頁只算一位）
        const selfId = document.cookie.split('; ').find(row => row.startsWith('user_id='))?.split('=')[1];
        const channel = supabase
            .channel(`draft-room-${leagueId}`, selfId ? { config: { presence: { key: selfId } } } : undefined)
            .on('presence', { event: 'sync' }, () => {
                setOnlineIds(new Set(Object.keys(channel.presenceState())));
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_picks', filter: `league_id=eq.${leagueId}` }, onChange)
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'league_statuses', filter: `league_id=eq.${leagueId}` }, (payload) => {
                if (payload?.new?.status) { lastConfirmRef.current = Date.now(); setLeagueStatus(payload.new.status); }
                onChange();
            })
            // 資料庫觸發器送出的 Broadcast（20270128_draft_broadcast.sql）：只通知「有變動」，內容不含選秀資料（#142）。
            // 收回 anon 讀取權限（20270129）之後，上面兩個 postgres_changes 不會再收到東西，只靠這個和 5 秒輪詢。
            .on('broadcast', { event: 'draft_changed' }, (msg) => {
                const st = msg?.payload?.status;
                if (st) { lastConfirmRef.current = Date.now(); setLeagueStatus(st); }
                onChange();
            })
            .subscribe((status) => {
                if (status !== 'SUBSCRIBED') {
                    realtimeLiveRef.current = false;
                    setOnlineIds(new Set());
                    setRtStatus(status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' ? 'down' : 'connecting');
                } else {
                    setRtStatus('live');
                    realtimeLiveRef.current = true;
                    if (selfId) channel.track({ at: Date.now() });
                }
            });
        const onVisible = () => {
            if (document.visibilityState === 'visible') refetchRef.current?.();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            clearTimeout(debounce);
            document.removeEventListener('visibilitychange', onVisible);
            realtimeLiveRef.current = false;
            supabase.removeChannel(channel);
        };
    }, [leagueId, isUnderMaintenance, draftClosed]);

    // 瀏覽器網路狀態
    useEffect(() => {
        const up = () => setBrowserOnline(true);
        const down = () => setBrowserOnline(false);
        setBrowserOnline(navigator.onLine);
        window.addEventListener('online', up);
        window.addEventListener('offline', down);
        return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
    }, []);

    // 選秀結果：打開分頁時讀取，之後每有新的選秀就更新
    useEffect(() => {
        if (mainTab !== 'results') return;
        let alive = true;
        setPicksLoading(true);
        fetch(`/api/league/${leagueId}/draft-picks`)
            .then(r => r.json())
            .then(d => { if (alive && d.success) { setAllPicks(d.picks || []); setAllPositions(d.positions || {}); } })
            .catch(() => { })
            .finally(() => { if (alive) setPicksLoading(false); });
        return () => { alive = false; };
    }, [leagueId, mainTab, draftState?.picks?.length]);

    // Timer Tick
    useEffect(() => {
        const timer = setInterval(() => {
            // Allow ticking to -1 to trigger "Auto picking..." state after showing 0
            setTimeLeft(prev => prev > -1 ? prev - 1 : -1);
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    // 一次性資料：球員、聯盟設定、成員
    useEffect(() => {
        const fetchData = async () => {
            setLoading(true);
            try {
                const responses = await Promise.all([
                    fetch('/api/playerslist?available=true'),
                    fetch(`/api/league-settings?league_id=${leagueId}`),
                    fetch(`/api/league/${leagueId}`),
                ]);
                const [playersData, settingsData, leagueData] = await Promise.all(responses.map(r => r.json()));
                if (playersData.success) setPlayers(playersData.players || []);
                if (settingsData.success && settingsData.data) {
                    setRosterPositions(settingsData.data.roster_positions || {});
                    setForeignerLimit(settingsData.data.foreigner_active_limit !== undefined ? settingsData.data.foreigner_active_limit : null);
                    setBatterStatCategories(settingsData.data.batter_stat_categories || []);
                    setPitcherStatCategories(settingsData.data.pitcher_stat_categories || []);
                }
                if (leagueData.success && leagueData.members) setMembers(leagueData.members);
            } catch (e) {
                console.error('Failed to load draft resources', e);
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [leagueId]);

    // 依所選數據區間載入球員數據與排名（排名＝聯盟計分項目的各項 Z 分數加總）
    useEffect(() => {
        let alive = true;
        const load = async () => {
            setStatsLoading(true);
            try {
                const w = encodeURIComponent(statWindow);
                const responses = await Promise.all([
                    fetch(`/api/playerStats/batting-summary?time_window=${w}`),
                    fetch(`/api/playerStats/pitching-summary?time_window=${w}`),
                    fetch(`/api/league/${leagueId}/rankings?time_window=${w}`),
                ]);
                const [battingData, pitchingData, rankingsData] = await Promise.all(responses.map(r => r.json()));
                if (!alive) return;
                const statsMap = {};
                if (battingData.success && battingData.stats) battingData.stats.forEach(s => statsMap[s.player_id] = s);
                if (pitchingData.success && pitchingData.stats) pitchingData.stats.forEach(s => statsMap[s.player_id] = s);
                setPlayerStats(statsMap);
                const rankMap = {};
                if (rankingsData.success && rankingsData.rankings) rankingsData.rankings.forEach(r => { rankMap[r.player_id] = r.rank; });
                setPlayerRankings(rankMap);
            } catch (e) {
                console.error('Failed to load draft stats', e);
            } finally {
                if (alive) setStatsLoading(false);
            }
        };
        load();
        return () => { alive = false; };
    }, [leagueId, statWindow]);

    // Set default sort when categories are loaded - REMOVED override to keep Rank as default
    useEffect(() => {
        // Force sort by rank when switching between batter/pitcher to provide consistent starting point
        setSortConfig({ key: 'rank', direction: 'asc' });
    }, [filterType]); // Trigger when filterType changes

    // ---------------------------------------------------------
    // Helper Logic 
    // ---------------------------------------------------------

    const getMemberNickname = (managerId) => {
        if (!managerId) return '-';
        const m = members.find(m => m.manager_id === managerId);
        return m?.nickname || '未知';
    };

    const filterPositions = (player) => {
        let positionList = player.position_list;
        if (!positionList) positionList = player.batter_or_pitcher === 'batter' ? 'Util' : 'P';

        const positions = positionList.split(',').map(p => p.trim());
        const validPositions = positions.filter(pos => rosterPositions[pos] && rosterPositions[pos] > 0);
        return validPositions.filter((p) => p !== 'NA').join(', ') || '—'; // 守位字串裡不放「NA」（那是二軍格的名稱）；沒有任何可放的守位就顯示「—」
    };

    const getPlayerStat = (playerId, statKey) => {
        const stats = playerStats[playerId];
        if (!stats) return '-';
        let fieldName = statKey;
        const matches = statKey.match(/\(([^)]+)\)/g);
        if (matches) fieldName = matches[matches.length - 1].replace(/[()]/g, '');

        if (isInfiniteRate(fieldName, stats)) return 'INF';

        const val = stats[fieldName.toLowerCase()];
        return (val !== undefined && val !== null) ? val : '-';
    };

    const getStatAbbr = (cat) => {
        const matches = cat.match(/\(([^)]+)\)/g);
        if (matches && matches.length > 0) {
            return matches[matches.length - 1].replace(/[()]/g, '');
        }
        return cat;
    };

    const getPlayerStatRaw = (playerId, statKey) => {
        const val = getPlayerStat(playerId, statKey);
        if (val === 'INF') return 999999;
        return val === '-' ? -999 : Number(val) || 0;
    };



    // ---------------------------------------------------------
    // Draft & Filtering Logic
    // ---------------------------------------------------------

    const { takenIds, recentPicks, myTeam, upcomingPicks, viewingTeam, foreignerCount, managerForeignerCounts } = useMemo(() => {
        if (!draftState?.picks) return { takenIds: new Set(), recentPicks: [], myTeam: [], upcomingPicks: [], viewingTeam: [], foreignerCount: 0, managerForeignerCounts: {} };
        const picks = draftState.picks;

        // Coerce player_id to string to ensure safe set properties
        const taken = new Set(picks.map(p => String(p.player_id)).filter(Boolean));

        // Recent Picks: "Draft History" order (Descending Pick Number - Newest First)
        // Ensure player object has identity accessible if it's nested or direct
        const recent = picks.filter(p => p.player_id).sort((a, b) => b.pick_number - a.pick_number);

        // My Team: Coerce manager_id to string for comparison
        const currentManagerId = String(myManagerId);
        const mine = picks.filter(p => String(p.manager_id) === currentManagerId && p.player_id).map(p => ({
            ...p.player,
            player_id: p.player_id,  // Ensure player_id is available for stats lookup
            round: p.round_number,
            pick: p.pick_number,
            name: p.player?.name || '未知',
            team: p.player?.team || '',
            position_list: p.player?.position_list || '',
            batter_or_pitcher: p.player?.batter_or_pitcher || '',
            position_list: p.player?.position_list || '',
            batter_or_pitcher: p.player?.batter_or_pitcher || '',
            original_name: p.player?.original_name || '',
            identity: p.player?.identity || '',
            real_life_status: p.player?.real_life_status || ''
        }));

        // Viewing Team (Opponent View)
        let viewingTeam = [];
        if (viewingManagerId) {
            const targetManagerId = String(viewingManagerId);
            viewingTeam = picks.filter(p => String(p.manager_id) === targetManagerId && p.player_id).map(p => ({
                ...p.player,
                player_id: p.player_id,
                round: p.round_number,
                pick: p.pick_number,
                name: p.player?.name || '未知',
                team: p.player?.team || '',
                position_list: p.player?.position_list || '',
                batter_or_pitcher: p.player?.batter_or_pitcher || '',
                position_list: p.player?.position_list || '',
                batter_or_pitcher: p.player?.batter_or_pitcher || '',
                original_name: p.player?.original_name || '',
                identity: p.player?.identity || '',
                real_life_status: p.player?.real_life_status || ''
            }));
        }

        // Upcoming
        let upcoming = draftState.nextPicks || [];
        if (draftState.currentPick && upcoming.length > 0 && upcoming[0].pick_id === draftState.currentPick.pick_id) {
            upcoming = upcoming.slice(1);
        }

        // Calculate Foreigner Counts for all managers
        const managerForeignerCounts = {};
        picks.forEach(p => {
            if (!p.player_id) return;
            const mid = String(p.manager_id);
            if (isForeigner(p.player?.identity ?? p.identity)) {
                managerForeignerCounts[mid] = (managerForeignerCounts[mid] || 0) + 1;
            }
        });

        const foreignerCount = managerForeignerCounts[String(myManagerId)] || 0;

        return { takenIds: taken, recentPicks: recent, myTeam: mine, upcomingPicks: upcoming, viewingTeam, foreignerCount, managerForeignerCounts };
    }, [draftState, myManagerId, viewingManagerId, foreignerLimit]);

    const handlePick = async (playerId) => {
        if (pickSubmitting || pickingId) return;
        setPickSubmitting(true);
        setPickingId(playerId); // Disable and show spinner for this ID

        try {
            const res = await fetch(`/api/league/${leagueId}/draft/pick`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ managerId: myManagerId, playerId })
            });
            const data = await res.json();

            if (!data.success) {
                notify({ type: 'error', title: '選秀失敗', message: data.error });
                setPickingId(null); // Re-enable on failure
                setPickSubmitting(false);
            } else {
                // Remove from local queue
                const qItem = queue.find(q => q.player_id === playerId);
                if (qItem) handleRemoveFromQueue(qItem.queue_id);

                // Keep all draft buttons disabled until state sync completes.
                try {
                    const stateRes = await fetch(`/api/league/${leagueId}/draft/state`);
                    const stateData = await stateRes.json();
                    setDraftState(stateData);
                } catch (e) {
                    console.error('Draft state refresh failed', e);
                } finally {
                    setPickingId(null);
                    setPickSubmitting(false);
                }
            }
        } catch (e) {
            console.error(e);
            setPickingId(null);
            setPickSubmitting(false);
        }
    };

    const handleSort = (key) => {
        setSortConfig(current => ({
            key,
            // 排名第一次點是由好到壞（1 在最上面），其他數據欄第一次點是由大到小
            direction: current.key === key
                ? (current.direction === 'desc' ? 'asc' : 'desc')
                : (key === 'rank' ? 'asc' : 'desc')
        }));
    };

    const filteredPlayers = useMemo(() => {
        let result = players.filter(p => {
            // Force string comparison for reliable filtering
            if (takenIds.has(String(p.player_id))) return false;

            if (searchTerm && !p.name.toLowerCase().includes(searchTerm.toLowerCase()) &&
                !p.team?.toLowerCase().includes(searchTerm.toLowerCase())) return false;

            if (filterType === 'batter' && p.batter_or_pitcher !== 'batter') return false;
            if (filterType === 'pitcher' && p.batter_or_pitcher !== 'pitcher') return false;

            if (filterPos !== 'All') {
                const posList = filterPositions(p);
                // Exact match against each token to avoid 'C' matching 'CF'
                if (!posList.split(', ').includes(filterPos)) return false;
            }

            if (filterTeam !== 'All' && (filterTeam === 'FA' ? !!p.team : p.team !== filterTeam)) return false;

            if (filterIdentity !== 'All') {
                const playerIsForeign = isForeigner(p);
                if (filterIdentity === 'Foreign' && !playerIsForeign) return false;
                if (filterIdentity === 'Local' && playerIsForeign) return false;
            }

            return true;
        });

        if (sortConfig.key) {
            result.sort((a, b) => {
                let valA, valB;
                if (sortConfig.key === 'rank') {
                    // Use 9999 for unranked players so they go to bottom in asc sort
                    valA = playerRankings[a.player_id] || 9999;
                    valB = playerRankings[b.player_id] || 9999;
                } else if (sortConfig.key === 'roster_percentage') {
                    valA = a.roster_percentage ?? 0;
                    valB = b.roster_percentage ?? 0;
                } else {
                    valA = getPlayerStatRaw(a.player_id, sortConfig.key);
                    valB = getPlayerStatRaw(b.player_id, sortConfig.key);
                }
                if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
                if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
                return 0;
            });
        }
        return result;
    }, [players, takenIds, searchTerm, filterType, filterPos, filterTeam, filterIdentity, sortConfig, playerStats, playerRankings]);

    // Ordinal suffix helper: 1 -> "1st", 2 -> "2nd", 3 -> "3rd", etc.
    const getOrdinal = (n) => {
        const s = ['th', 'st', 'nd', 'rd'];
        const v = n % 100;
        return n + (s[(v - 20) % 10] || s[v] || s[0]);
    };

    // Stats requiring PA/IP qualification (rate stats & lower-is-better stats)
    const batterQualifyStats = new Set(['cs', 'k', 'avg', 'gidp', 'obp', 'ops', 'slg']);
    const pitcherQualifyStats = new Set(['era', 'whip', 'bb/9', 'bb', 'er', 'ra', 'h/9', 'h', 'hbp', 'hr', 'ibb', 'k/9', 'k/bb', 'l', 'obpa', 'rl', 'win%']);

    // Stats where lower value = better ranking
    const batterLowerIsBetter = new Set(['cs', 'k', 'gidp']);
    const pitcherLowerIsBetter = new Set(['era', 'whip', 'bb/9', 'bb', 'er', 'ra', 'h/9', 'h', 'hbp', 'hr', 'ibb', 'l', 'obpa', 'rl']);

    // Compute CPBL stat rankings
    const cpblStatRankings = useMemo(() => {
        if (!playerStats || Object.keys(playerStats).length === 0) return {};

        const allStats = Object.entries(playerStats);
        const qualifyKey = filterType === 'batter' ? 'pa' : 'ip';
        const categories = filterType === 'batter' ? batterStatCategories : pitcherStatCategories;

        const qualifySet = filterType === 'batter' ? batterQualifyStats : pitcherQualifyStats;
        const lowerBetterSet = filterType === 'batter' ? batterLowerIsBetter : pitcherLowerIsBetter;

        // First filter out players with absolutely no stats
        const activePlayers = allStats.filter(([_, s]) => s[qualifyKey] != null && Number(s[qualifyKey]) > 0);

        // Sort active players by PA/IP descending to find top 60%
        const sortedByTime = [...activePlayers].sort((a, b) => Number(b[1][qualifyKey]) - Number(a[1][qualifyKey]));

        // Top 60% cutoff for Qualification
        const cutoff = Math.ceil(sortedByTime.length * 0.6);
        const qualifiedIds = new Set(sortedByTime.slice(0, cutoff).map(([id]) => String(id)));

        // For each scoring category, rank players
        const rankings = {}; // { player_id_string: { statAbbr: rank } }

        categories.forEach(cat => {
            const abbr = getStatAbbr(cat).toLowerCase();
            const requiresQualify = qualifySet.has(abbr);
            const isLowerBetter = lowerBetterSet.has(abbr);

            // Collect players with valid (non-null) stat values
            const entries = activePlayers
                // If it requires qualification, must be in top 60%
                .filter(([id]) => !requiresQualify || qualifiedIds.has(String(id)))
                .map(([id, s]) => ({ id: String(id), val: s[abbr] }))
                .filter(e => e.val != null && e.val !== '' && !isNaN(Number(e.val)))
                .map(e => ({ ...e, val: Number(e.val) }))
                .sort((a, b) => isLowerBetter ? a.val - b.val : b.val - a.val);

            let previousVal;
            let currentRank = 0;
            entries.forEach((entry, idx) => {
                if (idx === 0 || entry.val !== previousVal) {
                    currentRank = idx + 1;
                    previousVal = entry.val;
                }
                if (!rankings[entry.id]) rankings[entry.id] = {};
                rankings[entry.id][abbr] = currentRank;
            });
        });

        return rankings;
    }, [playerStats, filterType, batterStatCategories, pitcherStatCategories]);

    if (loading) return <PageLoader fullScreen text="載入選秀室中…" />;

    const baseStatCats = filterType === 'batter' ? batterStatCategories : pitcherStatCategories;
    const forcedStatCat = filterType === 'batter' ? 'At Bats (AB)' : 'Innings Pitched (IP)';
    const forcedStatAbbr = filterType === 'batter' ? 'AB' : 'IP';
    const hasForcedStat = baseStatCats.some(c => getStatAbbr(c) === forcedStatAbbr);
    const currentStatCats = hasForcedStat ? baseStatCats : [forcedStatCat, ...baseStatCats];

    // 守位篩選選項
    const getPosOptions = () => {
        const pitcherPos = ['SP', 'RP', 'P'];
        return Object.keys(rosterPositions)
            .filter(k => k !== 'BN' && k !== 'IL') // Exclude Bench and IL if needed
            .filter(k => !isNaSlotLabel(k)) // NA 格不能在選秀時指定
            .filter(k => {
                if (filterType === 'pitcher') {
                    return pitcherPos.includes(k);
                } else {
                    return !pitcherPos.includes(k);
                }
            });
    };

    // ---------------------------------------------------------
    // 畫面（只管外觀；資料與動作都來自上面的邏輯）
    // ---------------------------------------------------------

    // 計算型數據一律走共用格式（AVG .333、ERA 3.45、IP 9.1…）；0 以淡色顯示
    const renderStat = (val, cat) => {
        const shown = formatStatDisplayValue(val, getStatAbbr(cat));
        if (shown === '-' || shown === null || shown === undefined) return '-';
        if (typeof shown !== 'object' && Number(shown) === 0 && String(shown).trim() !== '') {
            return <span className="font-bold text-slate-400 dark:text-slate-500">{shown}</span>;
        }
        return shown;
    };

    const isMyTurn = draftState?.status === 'active' && draftState?.currentPick?.manager_id === myManagerId;
    // 還要等幾位才輪到自己：nextPicks 是所有還沒選的順位（第一個是目前這一手），找出自己最近的一手，前面隔了幾位
    const myWait = (() => {
        const list = draftState?.nextPicks || [];
        if (!myManagerId || list.length === 0) return null;
        const idx = list.findIndex((p) => String(p.manager_id) === String(myManagerId));
        if (idx < 0) return { done: true };
        return { ahead: idx, round: list[idx].round_number, pick: list[idx].pick_number };
    })();
    const limitReachedFor = (p) => isForeignPlayer(p) && foreignerLimit !== null && foreignerCount >= foreignerLimit;
    const pickDisabled = (p) => pickSubmitting || !!pickingId || !isMyTurn || takenIds.has(String(p.player_id)) || limitReachedFor(p);
    const isForcedCat = (cat, batter) => (batter ? (cat === 'At Bats (AB)' && !batterStatCategories.includes(cat)) : (cat === 'Innings Pitched (IP)' && !pitcherStatCategories.includes(cat)));
    const catsFor = (isBatter) => {
        const baseCats = isBatter ? batterStatCategories : pitcherStatCategories;
        const forcedCat = isBatter ? 'At Bats (AB)' : 'Innings Pitched (IP)';
        const hasForced = baseCats.some(c => getStatAbbr(c) === (isBatter ? 'AB' : 'IP'));
        return hasForced ? baseCats : [forcedCat, ...baseCats];
    };

    const renderDraftButton = (player, wide = false) => {
        const disabled = pickDisabled(player);
        const limited = limitReachedFor(player);
        return (
            <button
                onClick={() => handlePick(player.player_id)}
                disabled={disabled}
                className={`${wide ? 'w-full py-1.5' : 'min-w-[5.5rem] px-3 py-1.5'} whitespace-nowrap rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 ${disabled ? DISABLED_BTN_CLS : `${PRIMARY_BTN_CLS} active:scale-95`}`}
            >
                {pickingId === player.player_id && <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-900/40 border-t-slate-900" />}
                {pickingId === player.player_id ? '選秀中…' : limited ? '已達上限' : '選秀'}
            </button>
        );
    };

    const renderQueueStar = (player, small = false) => {
        const queued = isQueued(player.player_id);
        return (
            <button
                onClick={() => queued ? handleRemoveFromQueue(queue.find(q => q.player_id === player.player_id)?.queue_id) : handleAddToQueue(player)}
                disabled={queuingIds.has(player.player_id)}
                className={`${small ? 'h-6 w-6 text-[11px]' : 'h-7 w-7 text-xs'} shrink-0 rounded-full flex items-center justify-center transition-colors ${queued ? 'bg-amber-400 text-slate-900' : 'bg-beige-200 dark:bg-white/10 text-slate-400 hover:text-amber-500'}`}
                title={queued ? '從願望清單移除' : '加入願望清單'}
            >
                {queuingIds.has(player.player_id) ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" /> : (queued ? '★' : '☆')}
            </button>
        );
    };

    const renderRankTag = (playerId) => playerRankings[playerId]
        ? <span className="text-[10px] font-black text-cyan-600 dark:text-cyan-400">#{playerRankings[playerId]}</span>
        : null;

    // 一排小數據（橫向可捲動）
    const renderStatStrip = (player) => {
        const isBatter = player.batter_or_pitcher === 'batter';
        return (
            <ScrollStrip className="mt-2 flex gap-1.5" data-testid="stat-strip">
                {catsFor(isBatter).map(cat => (
                    <div key={cat} className="flex min-w-[2.4rem] shrink-0 flex-col items-center rounded-md bg-beige-200/80 dark:bg-slate-800/70 px-1.5 py-1">
                        <span className="text-[9px] font-semibold leading-none text-slate-500">{getStatAbbr(cat)}</span>
                        <span className={`mt-0.5 font-mono text-[11px] font-bold leading-tight ${isForcedCat(cat, isBatter) ? 'text-slate-500' : 'text-slate-800 dark:text-slate-200'}`}>{renderStat(getPlayerStat(player.player_id, cat), cat)}</span>
                    </div>
                ))}
            </ScrollStrip>
        );
    };

    const renderQueueItem = (item, index) => {
        const player = players.find(p => p.player_id === item.player_id) || item.player;
        if (!player) return null;
        const showOriginalName = player.original_name && player.original_name !== player.name;
        const full = { ...player, player_id: item.player_id };
        return (
            <div key={item.queue_id} className="rounded-xl border border-beige-300 dark:border-white/10 bg-beige-200/70 dark:bg-white/5 p-3">
                <div className="flex items-start gap-2.5">
                    <div className="flex flex-col items-center gap-0.5">
                        <span className="font-mono text-xs font-black text-cyan-600 dark:text-cyan-400">{index + 1}</span>
                        <button onClick={() => handleReorderQueue(index, 'up')} className="px-1 text-[10px] leading-none text-slate-400 hover:text-slate-900 dark:hover:text-white">▲</button>
                        <button onClick={() => handleReorderQueue(index, 'down')} className="px-1 text-[10px] leading-none text-slate-400 hover:text-slate-900 dark:hover:text-white">▼</button>
                    </div>
                    <PlayerAvatar player={full} size="h-9 w-9" textSize="text-xs" />
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                            {renderRankTag(player.player_id)}
                            <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{player.name}</span>
                            <TeamChip team={player.team} />
                            {isForeignPlayer(player) && <ForeignChip />}
                        </div>
                        <div className="text-[11px] text-slate-500">{filterPositions(player)}{showOriginalName ? ` ・ ${player.original_name}` : ''}</div>
                    </div>
                    <button disabled={queuingIds.has(item.player_id)} onClick={() => handleRemoveFromQueue(item.queue_id)} className="flex h-6 w-6 items-center justify-center text-slate-400 hover:text-red-500" aria-label="移出願望清單">
                        {queuingIds.has(item.player_id) ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" /> : '×'}
                    </button>
                </div>
                {renderStatStrip(player)}
                <div className="mt-2">{renderDraftButton(player, true)}</div>
            </div>
        );
    };

    const renderPickRow = (pick) => {
        const pl = { ...pick.player, player_id: pick.player_id };
        return (
            <div key={pick.pick_id} className="flex items-center gap-2.5 rounded-xl border border-beige-300 dark:border-white/10 bg-beige-200/70 dark:bg-white/5 p-2">
                <div className="flex min-w-[2.6rem] flex-col items-center">
                    <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-xs font-black text-cyan-700 dark:text-cyan-300">#{pick.pick_number}</span>
                    <span className="mt-0.5 max-w-[3.6rem] truncate text-[9px] text-slate-500" title={getMemberNickname(pick.manager_id)}>{getMemberNickname(pick.manager_id)}</span>
                </div>
                <PlayerAvatar player={pl} size="h-8 w-8" textSize="text-xs" />
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        {renderRankTag(pick.player_id)}
                        <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{pick.player?.name}</span>
                        {isForeignPlayer(pick.player || pick) && <ForeignChip />}
                    </div>
                    <div className="text-[10px] text-slate-500">{filterPositions(pick.player || {})}</div>
                </div>
                <TeamChip team={pick.player?.team} />
            </div>
        );
    };

    const renderUpcomingRow = (pick) => (
        <div key={pick.pick_id} className="flex items-center justify-between rounded-xl border border-beige-300 dark:border-white/10 bg-beige-200/70 dark:bg-white/5 px-3 py-2">
            <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-slate-500">第 {pick.pick_number} 順位</span>
                {pick.manager_id === myManagerId
                    ? <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">你</span>
                    : <span className="text-sm font-bold text-slate-800 dark:text-slate-200">{getMemberNickname(pick.manager_id)}</span>}
            </div>
            <span className="text-[11px] text-slate-500">第 {pick.round_number} 輪</span>
        </div>
    );

    const renderTeamPlayer = (p, i) => {
        const showOriginalName = p.original_name && p.original_name !== p.name;
        return (
            <div key={i} className="rounded-xl border border-beige-300 dark:border-white/10 bg-beige-200/70 dark:bg-white/5 p-3">
                <div className="flex items-center gap-2.5">
                    <PlayerAvatar player={p} size="h-9 w-9" textSize="text-xs" />
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                            {renderRankTag(p.player_id)}
                            <span className="text-sm font-bold text-slate-900 dark:text-white">{p.name}</span>
                            <TeamChip team={p.team} />
                            {isForeignPlayer(p) && <ForeignChip />}
                        </div>
                        <div className="text-[11px] text-slate-500">{filterPositions(p)}{showOriginalName ? ` ・ ${p.original_name}` : ''}</div>
                    </div>
                </div>
                {renderStatStrip(p)}
            </div>
        );
    };

    // 小型球員格（尚未指定位置的球員）
    const renderUnassignedCard = (player, onClick) => (
        <div
            key={player.player_id}
            onClick={onClick}
            className={`rounded-xl border border-beige-300 dark:border-white/10 bg-beige-200/70 dark:bg-white/5 p-2.5 text-center ${onClick ? 'cursor-pointer hover:border-cyan-500/60 hover:bg-white dark:hover:bg-white/10 transition-colors' : ''}`}
        >
            <div className="flex flex-col items-center gap-1.5">
                <PlayerAvatar player={player} size="h-10 w-10" textSize="text-sm" />
                <div className="w-full">
                    <div className="flex flex-wrap items-center justify-center gap-1 text-xs font-bold text-slate-900 dark:text-white">
                        {renderRankTag(player.player_id)}
                        <span className="truncate">{player.name}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-1">
                        <TeamChip team={player.team} />
                        {isForeignPlayer(player) && <ForeignChip />}
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">{filterPositions(player)}</div>
                </div>
            </div>
        </div>
    );

    // 數據區間選單（和球員頁籤是同一個設定：選了之後，球員表、陣容的數據都用這個區間）
    const renderWindowSelect = (testId) => (
        <div className="flex items-center gap-1.5">
            <Dropdown data-testid={testId} className={SELECT_CLS} value={statWindow} onChange={e => setStatWindow(e.target.value)} title="陣容裡球員的數據依此區間計算">
                <option value="2026 Season">2026 球季</option>
                <option value="2025 Season">2025 球季</option>
            </Dropdown>
            {statsLoading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-cyan-500 border-t-transparent" />}
        </div>
    );

    // 陣容指定表（打者／投手／板凳）。我的陣容可以點空位指定、可移除；聯盟陣容只能看。
    const renderRosterGroups = (isLeagueView) => {
        const BATTER_POSITIONS = ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util', 'DH'];
        const PITCHER_POSITIONS = ['SP', 'RP', 'P'];

        const allSlots = Object.keys(rosterPositions).flatMap(slot => {
            const count = rosterPositions[slot];
            return Array.from({ length: count }).map((_, idx) => (count > 1 ? `${slot}${idx + 1}` : slot));
        });
        const batterSlots = [];
        const pitcherSlots = [];
        const benchSlots = [];
        allSlots.forEach(slotKey => {
            const label = slotKey.replace(/\d+$/, '');
            if (BATTER_POSITIONS.includes(label)) batterSlots.push(slotKey);
            else if (PITCHER_POSITIONS.includes(label)) pitcherSlots.push(slotKey);
            else if (!isNaSlotLabel(label)) benchSlots.push(slotKey); // NA 格不列入板凳
        });
        const benchWithExtra = withExtraBench(benchSlots, isLeagueView ? viewingRosterAssignments : draftRosterAssignments);

        const findAssignment = (slotKey) => (isLeagueView
            ? viewingRosterAssignments.find(a => a.roster_slot === slotKey)
            : getAssignedPlayer(slotKey));

        const renderRow = (slotKey, statCatsOf) => {
            const slotLabel = slotKey.replace(/\d+$/, '');
            const assignment = findAssignment(slotKey);
            const isBatter = assignment?.batter_or_pitcher !== 'pitcher';
            return (
                <div
                    key={slotKey}
                    className={`flex items-center gap-2 border-b border-beige-200 dark:border-white/5 px-3 py-2 last:border-0 transition-colors `}
                >
                    <span className="w-11 shrink-0 rounded-md border border-cyan-500/30 bg-cyan-500/10 py-1 text-center text-[11px] font-black text-cyan-700 dark:text-cyan-300">{slotLabel}</span>
                    {assignment ? (
                        <>
                            <div className="flex w-14 shrink-0 justify-start"><PlayerAvatar player={assignment} size="h-8 w-8" textSize="text-xs" /></div>
                            <div className="w-44 shrink-0 min-w-0">
                                <div className="flex items-center gap-1 text-xs font-bold text-slate-900 dark:text-white">
                                    {renderRankTag(assignment.player_id)}
                                    <span className="min-w-0 truncate">{assignment.name}</span>
                                    <TeamChip team={assignment.team} />
                                    {isForeignPlayer(assignment) && <ForeignChip />}
                                </div>
                                <div data-testid="roster-eligible" title="這位球員在這個聯盟可以放的守位" className="mt-0.5 break-words text-[10px] font-medium leading-tight text-slate-500 dark:text-slate-400">{filterPositions(assignment)}</div>
                            </div>
                            <div className="flex flex-1 gap-1 overflow-x-auto scrollbar-hide font-mono text-[11px]">
                                {statCatsOf(isBatter).map(cat => (
                                    <div key={cat} className={`w-[34px] shrink-0 text-center ${isForcedCat(cat, isBatter) ? 'text-slate-500' : 'text-slate-800 dark:text-slate-200'}`}>
                                        {renderStat(getPlayerStat(assignment.player_id, cat), cat)}
                                    </div>
                                ))}
                            </div>
                        </>
                    ) : (
                        <span className="text-xs italic text-slate-400 dark:text-slate-500">Empty</span>
                    )}
                </div>
            );
        };

        // 手機版：第一排 守位＋球員名，第二排各項數據（一行、可左右滑動）
        const renderRowMobile = (slotKey) => {
            const slotLabel = slotKey.replace(/\d+$/, '');
            const assignment = findAssignment(slotKey);
            const isBatter = assignment?.batter_or_pitcher !== 'pitcher';
            const isBench = slotLabel === 'BN' || slotLabel === 'IL';
            const slotTone = isBench
                ? 'border-slate-300 bg-slate-200 text-slate-700 dark:border-slate-600 dark:bg-slate-700/60 dark:text-slate-200'
                : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300';
            return (
                <div key={slotKey} className="flex flex-col gap-2 border-b border-slate-100 bg-white px-3 py-2.5 last:border-0 dark:border-white/5 dark:bg-slate-900">
                    <div className="flex items-center gap-3">
                        <span className={`flex h-9 w-12 shrink-0 items-center justify-center rounded-lg border text-xs font-black ${assignment ? slotTone : 'border-dashed border-slate-300 text-slate-400 dark:border-slate-700 dark:text-slate-500'}`}>{slotLabel}</span>
                        {assignment ? (
                            <>
                                <PlayerAvatar player={assignment} size="h-10 w-10" textSize="text-xs" />
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                        {renderRankTag(assignment.player_id)}
                                        <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{assignment.name}</span>
                                        <span className={`text-xs font-bold ${getTeamColor(assignment.team)}`}>{getTeamAbbr(assignment.team)}</span>
                                        {isForeignPlayer(assignment) && <ForeignChip />}
                                    </div>
                                    <div className="mt-0.5 text-xs font-medium text-slate-700 dark:text-slate-400">{filterPositions(assignment)}</div>
                                </div>
                            </>
                        ) : (
                            <span className="text-sm font-bold italic text-slate-400 dark:text-slate-500">Empty</span>
                        )}
                    </div>
                    {assignment && (
                        <DragScroll className="scrollbar-hide -mx-3 overflow-x-auto px-3">
                            <div className="flex">
                                {catsFor(isBatter).map(cat => (
                                    <div key={cat} className="flex w-14 shrink-0 flex-col items-center justify-center py-0.5" title={cat}>
                                        <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500">{getStatAbbr(cat)}</span>
                                        <span className={`font-mono text-sm font-bold ${isForcedCat(cat, isBatter) ? 'text-slate-400 dark:text-slate-500' : 'text-cyan-700 dark:text-cyan-300'}`}>{renderStat(getPlayerStat(assignment.player_id, cat), cat)}</span>
                                    </div>
                                ))}
                            </div>
                        </DragScroll>
                    )}
                </div>
            );
        };

        const renderGroup = (title, slots, isPitcher, tone) => {
            if (!slots || slots.length === 0) return null;
            const statCats = catsFor(!isPitcher);
            return (
                <div className="mb-5" key={title}>
                    <h3 className="mb-2 flex items-center gap-2 text-base font-black text-slate-800 dark:text-slate-100 lg:text-sm">
                        <span className={`h-5 w-1.5 rounded-full lg:h-4 lg:w-1 ${tone}`} />{title}
                        <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">{slots.filter(k => findAssignment(k)).length} 人</span>
                    </h3>
                    <div className="overflow-hidden rounded-xl border border-beige-300 bg-white dark:border-white/10 dark:bg-slate-900 lg:hidden">
                        {slots.map(slotKey => renderRowMobile(slotKey))}
                    </div>
                    <div className="hidden min-w-[520px] rounded-xl border border-beige-300 dark:border-white/10 lg:block">
                        <div>
                            <div data-testid="roster-sticky-header" className="sticky -top-4 z-10 flex items-center gap-2 rounded-t-[11px] sm:-top-5 border-b border-beige-300 dark:border-white/10 bg-beige-200 dark:bg-slate-800 px-3 py-1.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                <span className="w-11 shrink-0 text-center">位置</span>
                                <span className="w-14 shrink-0" />
                                <span className="w-44 shrink-0">球員</span>
                                <div className="flex flex-1 gap-1">
                                    {statCats.map(cat => (
                                        <div key={cat} className={`w-[34px] shrink-0 text-center ${isForcedCat(cat, !isPitcher) ? 'text-slate-400' : ''}`} title={cat}>{getStatAbbr(cat)}</div>
                                    ))}
                                </div>
                                {!isLeagueView && <span className="w-4 shrink-0" />}
                            </div>
                            {slots.map(slotKey => renderRow(slotKey, (b) => catsFor(b)))}
                        </div>
                    </div>
                </div>
            );
        };

        const renderBench = (slots) => {
            if (!slots || slots.length === 0) return null;
            return (
                <div className="mb-5" key="Bench">
                    <h3 className="mb-2 flex items-center gap-2 text-sm font-black text-slate-800 dark:text-slate-100">
                        <span className="h-4 w-1 rounded-full bg-slate-400" />板凳
                    </h3>
                    <div className="overflow-hidden rounded-xl border border-beige-300 dark:border-white/10 lg:hidden">
                        {slots.map(slotKey => renderRowMobile(slotKey))}
                    </div>
                    <div className="hidden overflow-x-auto rounded-xl border border-beige-300 dark:border-white/10 lg:block">
                        <div className="min-w-[520px]">{slots.map(slotKey => renderRow(slotKey, (b) => catsFor(b)))}</div>
                    </div>
                </div>
            );
        };

        return (
            <>
                {renderGroup('打者', batterSlots, false, 'bg-cyan-500')}
                {renderGroup('投手', pitcherSlots, true, 'bg-sky-500')}
                {renderBench(benchWithExtra)}
            </>
        );
    };

    // 板凳沒有人數限制：自動排位多出來的球員（BN2、BN3…）一律接在板凳格後面
    const withExtraBench = (slotKeys, assignments) => {
        const known = new Set(slotKeys);
        const extra = (assignments || [])
            .map(a => a.roster_slot)
            .filter(k => k && !known.has(k) && k.replace(/\d+$/, '') === 'BN');
        return [...slotKeys, ...new Set(extra)];
    };

    const renderTabs = (tabs, current, onSelect, size = 'md') => (
        <div className="flex gap-1 overflow-x-auto scrollbar-hide">
            {tabs.map(tab => (
                <button
                    key={tab.key}
                    onClick={() => onSelect(tab.key)}
                    className={`whitespace-nowrap rounded-lg px-3 ${size === 'sm' ? 'py-1 text-xs' : 'py-1.5 text-sm'} font-bold transition-colors ${current === tab.key ? 'bg-cyan-500 text-slate-950' : 'text-slate-600 dark:text-slate-300 hover:bg-beige-200 dark:hover:bg-white/10'}`}
                >
                    {tab.label}
                </button>
            ))}
        </div>
    );

    const collapseButton = (open, toggle) => (
        <button onClick={toggle} className={`${ICON_BTN} h-7 w-7`} aria-label={open ? '收合' : '展開'}>
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={open ? 'M5 15l7-7 7 7' : 'M19 9l-7 7-7-7'} /></svg>
        </button>
    );

    const finished = draftState?.status === 'complete' || draftState?.status === 'completed';
    // 輪到自己時，倒數卡片整個換成明亮的琥珀橘色（字改深色，維持可讀）。要放在 finished 之後，否則會在初始化前被讀取
    const turnOn = isMyTurn && !finished;
    const visiblePlayers = filteredPlayers.slice(0, visibleCount);
    const statusLabel = STATUS_LABELS[leagueStatus] || leagueStatus;

    const renderModalShell = (title, onClose, children) => (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-4" onClick={onClose}>
            <div className={`${CARD} flex max-h-[85vh] w-full max-w-lg flex-col p-5`} onClick={(e) => e.stopPropagation()}>
                <h3 className="mb-4 text-lg font-black text-slate-900 dark:text-white">{title}</h3>
                {children}
            </div>
        </div>
    );

    return (
        <div className="relative flex h-screen flex-col overflow-hidden bg-linear-to-br from-beige-200 via-beige-100 to-beige-200 p-3 font-sans text-slate-900 dark:bg-none dark:bg-slate-950 dark:text-slate-100 sm:p-4">

            {/* 聯盟狀態不是「選秀中」時，鎖住選秀室 */}
            {leagueStatus !== null && leagueStatus !== 'drafting now' && (
                <div className="absolute inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-md">
                    <div className={`${CARD} mx-4 w-full max-w-sm p-8 text-center`}>
                        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-cyan-500/15 text-2xl">🔒</div>
                        <h2 data-testid="draft-lock-title" className="mb-2 text-xl font-black text-slate-900 dark:text-white">{leagueStatus === 'pre-draft' ? '選秀室尚未開放' : '選秀室已關閉'}</h2>
                        <p className="mb-6 text-sm text-slate-500 dark:text-slate-400">{leagueStatus === 'pre-draft' ? '選秀開始前約 1 小時會自動開放。' : '選秀已經結束。'}目前聯盟狀態：<span className="font-bold text-cyan-600 dark:text-cyan-300">{statusLabel}</span></p>
                        <button onClick={() => router.push(`/league/${leagueId}`)} className={`${PRIMARY_BTN_CLS} rounded-xl px-6 py-2.5 text-sm`}>回到聯盟</button>
                    </div>
                </div>
            )}

            <LegendModal
                isOpen={showLegend}
                onClose={() => setShowLegend(false)}
                batterStats={batterStatCategories}
                pitcherStats={pitcherStatCategories}
            />

            {/* 頂部：回首頁、標題 */}
            <div className="mb-2.5 flex shrink-0 items-center gap-3">
                <button onClick={() => router.push('/home')} className={`${ICON_BTN} px-3 py-1.5 text-xs font-bold`}>← 回首頁</button>
                <h1 className="text-base font-black tracking-wide text-slate-900 dark:text-white sm:text-lg">選秀室</h1>
                {(() => {
                    const ago = sync.at ? Math.max(0, Math.round((Date.now() - sync.at) / 1000)) : null;
                    let level = 'ok', label = 'Realtime 即時推送';
                    if (!browserOnline) { level = 'bad'; label = '網路已斷線'; }
                    else if (!sync.ok) { level = 'bad'; label = '無法連上系統'; }
                    else if (rtStatus !== 'live') { level = 'warn'; label = rtStatus === 'connecting' ? '連線中…（暫時每 5 秒輪詢）' : '輪詢模式（每 5 秒）'; }
                    const tone = level === 'ok' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : level === 'warn' ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300';
                    const dot = level === 'ok' ? 'bg-emerald-500' : level === 'warn' ? 'bg-amber-500' : 'bg-red-500 animate-pulse';
                    return (
                        <div data-testid="conn-status" data-level={level} data-rt={rtStatus} className={`ml-auto flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-bold ${tone}`}
                            title={`更新方式：${rtStatus === 'live' ? 'Realtime 推送為主，每 60 秒補查一次' : rtStatus === 'connecting' ? '連線中，暫時每 5 秒輪詢' : '推送中斷，改用每 5 秒輪詢'}；最近一次同步：${ago === null ? '尚未同步' : `${ago} 秒前、延遲 ${sync.ms} ms`}`}>
                            <span className={`h-2 w-2 rounded-full ${dot}`} />
                            <span className="hidden sm:inline">更新方式：{label}</span><span className="sm:hidden">{level === 'ok' ? '即時' : level === 'warn' ? '輪詢' : '斷線'}</span>
                            {sync.ms !== null && sync.ok && browserOnline && <span className="hidden font-mono font-medium opacity-80 sm:inline">{sync.ms} ms</span>}
                        </div>
                    );
                })()}
                {/* 手機：分頁收在右上角 */}
                {(() => {
                    const MOBILE_TABS = [
                        { key: 'players', label: '球員' },
                        { key: 'queue', label: '願望清單', count: queue.length || null },
                        { key: 'league_rosters', label: '聯盟陣容' },
                        { key: 'results', label: '選秀結果' },
                        { key: 'team_rank', label: '玩家排名' },
                        { key: 'picks', label: '選秀紀錄' },
                    ];
                    const cur = MOBILE_TABS.find(t => t.key === mainTab) || MOBILE_TABS[0];
                    return (
                        <div className="relative shrink-0 lg:hidden">
                            <button type="button" data-testid="mobile-tab-menu" onClick={() => setShowTabMenu(v => !v)} aria-expanded={showTabMenu}
                                className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-black text-slate-950 shadow">
                                {cur.label}
                                <svg className={`h-3 w-3 transition-transform ${showTabMenu ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M19 9l-7 7-7-7" /></svg>
                            </button>
                            {showTabMenu && (
                                <>
                                    <div className="fixed inset-0 z-30" onClick={() => setShowTabMenu(false)} />
                                    <div data-testid="mobile-tab-list" className="absolute right-0 top-full z-40 mt-1.5 w-40 overflow-hidden rounded-xl border border-beige-300 bg-white p-1 shadow-xl dark:border-white/10 dark:bg-slate-900">
                                        {MOBILE_TABS.map(tab => (
                                            <button key={tab.key} type="button" onClick={() => { setMainTab(tab.key); setShowTabMenu(false); }}
                                                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-bold ${mainTab === tab.key ? 'bg-cyan-500 text-slate-950' : 'text-slate-700 hover:bg-beige-200 dark:text-slate-200 dark:hover:bg-white/10'}`}>
                                                {tab.label}
                                                {tab.count ? <span className="rounded-full bg-cyan-500/20 px-1.5 text-[10px] font-black leading-4 text-cyan-700 dark:text-cyan-300">{tab.count}</span> : null}
                                            </button>
                                        ))}
                                    </div>
                                </>
                            )}
                        </div>
                    );
                })()}
            </div>

            {/* 倒數與輪到誰＋順位列 */}
            <div className="mb-2.5 flex shrink-0 flex-col items-stretch gap-2.5 md:flex-row">
                <div data-testid="turn-card" data-my-turn={isMyTurn && !finished ? '1' : '0'} className={`flex min-w-0 shrink-0 items-center gap-3 rounded-2xl border p-3 shadow-lg transition-colors md:min-w-[260px] ${turnOn ? 'border-amber-300 bg-gradient-to-r from-amber-400 to-orange-400 text-slate-950 shadow-amber-500/40' : 'border-beige-300 bg-beige-200 text-slate-900 shadow-[0_1px_3px_rgba(120,90,40,0.12),0_10px_24px_-12px_rgba(120,90,40,0.35)] dark:border-slate-800 dark:bg-slate-950 dark:text-white dark:shadow-lg'}`}>
                    <div className="flex min-w-[76px] flex-col items-center justify-center">
                        <div className={`font-mono text-2xl font-black tabular-nums tracking-tight sm:text-3xl ${timeLeft < 10 && draftState?.status !== 'pre-draft' && !finished ? (turnOn ? 'animate-pulse text-red-700' : 'animate-pulse text-red-600 dark:text-red-400') : turnOn ? 'text-slate-950' : 'text-cyan-700 dark:text-cyan-300'}`}>
                            {finished ? (
                                <span className="whitespace-nowrap text-lg text-emerald-700 dark:text-emerald-300">已結束</span>
                            ) : timeLeft < 0 && draftState?.status !== 'pre-draft' ? (
                                <span className="animate-pulse whitespace-nowrap text-lg text-red-600 dark:text-red-400">自動選秀</span>
                            ) : (
                                formatTime(timeLeft < 0 ? 0 : timeLeft)
                            )}
                        </div>
                        <div className={`mt-0.5 text-[10px] font-semibold tracking-wide ${turnOn ? 'text-slate-900/80' : 'text-beige-700 dark:text-slate-400'}`}>
                            {draftState?.status === 'pre-draft' ? '距離開始' : finished ? '' : '剩餘時間'}
                        </div>
                    </div>

                    <div className={`flex min-w-0 flex-1 flex-col justify-center border-l pl-3 ${turnOn ? 'border-slate-950/25' : 'border-beige-400/60 dark:border-white/10'}`}>
                        {!draftState?.currentPick ? (
                            <>
                                <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">選秀室</div>
                                {draftState?.status === 'pre-draft' && draftState.startTime && (
                                    <div className="mt-0.5 truncate text-xs text-beige-700 dark:text-slate-400">
                                        {new Date(draftState.startTime).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}
                                    </div>
                                )}
                            </>
                        ) : (
                            <>
                                <div className="flex flex-wrap items-baseline gap-1.5">
                                    <span className={`text-[10px] tracking-wide ${turnOn ? 'text-slate-900/80' : 'text-beige-700 dark:text-slate-400'}`}>輪到</span>
                                    <span className={`truncate text-sm font-black ${isMyTurn ? 'text-slate-950' : 'text-slate-900 dark:text-slate-100'}`}>
                                        {isMyTurn ? '🟢 你' : getMemberNickname(draftState.currentPick.manager_id)}
                                    </span>
                                </div>
                                <div className={`text-xs ${turnOn ? 'font-semibold text-slate-900/85' : 'text-beige-700 dark:text-slate-400'}`}>
                                    <span className={`font-bold ${turnOn ? 'text-slate-950' : 'text-cyan-700 dark:text-cyan-300'}`}>第 {draftState.currentPick.round_number} 輪</span>
                                    <span className={`mx-1 ${turnOn ? 'text-slate-900/40' : 'text-beige-500 dark:text-slate-600'}`}>|</span>第 {draftState.currentPick.pick_number} 順位
                                </div>
                                {!isMyTurn && myWait && !myWait.done && (
                                    <div data-testid="my-wait" className={`text-xs font-bold ${myWait.ahead <= 1 ? 'text-amber-700 dark:text-amber-300' : 'text-beige-800 dark:text-slate-300'}`}>
                                        {myWait.ahead === 1 ? '下一位就輪到你' : `還有 ${myWait.ahead} 位輪到你`}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>

                <div className={`${CARD} flex min-w-0 flex-1 gap-2 overflow-hidden p-2`}>
                    <div className="flex min-w-0 shrink-0 items-center gap-2 border-r border-slate-200 pr-2 dark:border-white/10">
                        <span className="shrink-0 text-[10px] font-bold text-slate-500">上一位</span>
                        {recentPicks.length > 0 ? (() => {
                            const lastPick = recentPicks[0];
                            const pl = { ...lastPick.player, player_id: lastPick.player_id };
                            return (
                                <div className="flex min-w-0 items-center gap-2 pr-1">
                                    <PlayerAvatar player={pl} size="h-8 w-8" textSize="text-xs" />
                                    <div className="flex min-w-0 flex-col">
                                        <div className="flex items-center gap-1.5">
                                            <span className="truncate text-xs font-bold leading-none text-slate-900 dark:text-white">{lastPick.player?.name}</span>
                                            <TeamChip team={lastPick.player?.team} />
                                        </div>
                                        <div className="mt-0.5 truncate text-[10px] leading-tight text-slate-500">
                                            {getMemberNickname(lastPick.manager_id)} <span className="hidden sm:inline">(#{lastPick.pick_number})</span>
                                        </div>
                                    </div>
                                </div>
                            );
                        })() : (
                            <span className="px-1 text-xs italic text-slate-400">尚無</span>
                        )}
                    </div>

                    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-hide">
                        <span className="mr-0.5 shrink-0 text-[10px] font-bold text-slate-500">接下來</span>
                        {draftState?.currentPick && (
                            <div className="flex shrink-0 animate-pulse items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-cyan-500/10 px-2.5 py-1">
                                <span className="font-mono text-[10px] text-cyan-700 dark:text-cyan-300">#{draftState.currentPick.pick_number}</span>
                                <span className="text-[11px] font-bold text-slate-900 dark:text-white">{getMemberNickname(draftState.currentPick.manager_id)}</span>
                            </div>
                        )}
                        {upcomingPicks.slice(0, 8).map((pick) => (
                            <div key={pick.pick_id} className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 ${pick.manager_id === myManagerId ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-beige-300 bg-slate-50 dark:border-white/10 dark:bg-white/5'}`}>
                                <span className="font-mono text-[10px] text-slate-500">#{pick.pick_number}</span>
                                <span className={`text-[11px] font-bold ${pick.manager_id === myManagerId ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-200'}`}>{getMemberNickname(pick.manager_id)}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            {/* 上線狀態：桌機一整排；手機收成一行摘要，點開才看每個人 */}
            {members.length > 0 && (() => {
                const onlineCount = members.filter(m => onlineIds.has(m.manager_id)).length;
                const turnMember = members.find(m => m.manager_id === draftState?.currentPick?.manager_id);
                return (
                    <>
                        <div className="mb-2.5 shrink-0 lg:hidden">
                          <div className="flex items-stretch gap-1.5">
                            <button type="button" data-testid="presence-toggle" onClick={() => setShowPresence(v => !v)}
                                className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-beige-300 bg-beige-100 px-3 py-1.5 text-left text-xs font-bold text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
                                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.8)]" />
                                <span className="shrink-0">線上 {onlineCount}/{members.length}</span>
                                {turnMember && !finished && <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">輪到：{turnMember.nickname}{turnMember.manager_id === myManagerId ? '（你）' : ''}</span>}
                                <svg className={`ml-auto h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${showPresence ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
                            </button>
                            {foreignerLimit !== null && (
                                <div data-testid="foreigner-chip-mobile" className={`flex shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold ${foreignerCount >= foreignerLimit ? 'border-red-500/40 bg-red-500/10' : 'border-beige-300 bg-beige-100 dark:border-white/10 dark:bg-white/5'}`}>
                                    <span className="text-slate-500 dark:text-slate-400">外籍</span>
                                    <span className={`text-xs font-black ${foreignerCount >= foreignerLimit ? 'text-red-500' : 'text-slate-900 dark:text-white'}`}>{foreignerCount}/{foreignerLimit}</span>
                                    {foreignerCount >= foreignerLimit && <span className="text-[10px] font-black text-red-500">滿</span>}
                                </div>
                            )}
                          </div>
                            {showPresence && (
                                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                                    {members.map(m => {
                                        const online = onlineIds.has(m.manager_id);
                                        const isTurn = draftState?.currentPick?.manager_id === m.manager_id;
                                        return (
                                            <div key={m.manager_id} data-online={online ? '1' : '0'} className={`flex min-w-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${online ? 'border-emerald-500/40 bg-emerald-500/10 text-slate-800 dark:text-slate-100' : 'border-beige-300 bg-slate-50 text-slate-400 dark:border-white/10 dark:bg-white/5 dark:text-slate-500'} ${isTurn ? 'ring-1 ring-cyan-400/60' : ''}`}>
                                                <span className={`h-2 w-2 shrink-0 rounded-full ${online ? 'bg-emerald-500' : 'bg-slate-400/60'}`} />
                                                <span className="min-w-0 flex-1 truncate">{m.nickname}{m.manager_id === myManagerId ? '（你）' : ''}</span>
                                                {isTurn && <span className="shrink-0 text-[10px] font-semibold text-cyan-600 dark:text-cyan-300">輪到</span>}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                        <div data-testid="presence-bar" className="mb-2.5 hidden shrink-0 items-center gap-1.5 overflow-x-auto scrollbar-hide lg:flex">
                            <span className="mr-0.5 shrink-0 text-[10px] font-bold text-slate-500">
                                線上 {onlineCount}/{members.length}
                            </span>
                            {members.map(m => {
                                const online = onlineIds.has(m.manager_id);
                                const isTurn = draftState?.currentPick?.manager_id === m.manager_id;
                                return (
                                    <div key={m.manager_id} data-online={online ? '1' : '0'} className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${online ? 'border-emerald-500/40 bg-emerald-500/10 text-slate-800 dark:text-slate-100' : 'border-beige-300 bg-slate-50 text-slate-400 dark:border-white/10 dark:bg-white/5 dark:text-slate-500'} ${isTurn ? 'ring-1 ring-cyan-400/60' : ''}`}>
                                        <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.8)]' : 'bg-slate-400/60'}`} />
                                        {m.nickname}{m.manager_id === myManagerId ? '（你）' : ''}
                                        {isTurn && <span className="text-[10px] font-semibold text-cyan-600 dark:text-cyan-300">輪到</span>}
                                    </div>
                                );
                            })}
                        </div>
                    </>
                );
            })()}

            {/* 分頁 */}
            <div className="mb-2.5 hidden shrink-0 items-center justify-between gap-2 lg:flex">
                <div className="hidden lg:block">
                    {renderTabs([
                        { key: 'players', label: '球員' },
                        { key: 'roster', label: `我的陣容（${draftRosterAssignments.length}）` },
                        { key: 'league_rosters', label: '聯盟陣容' },
                        { key: 'results', label: '選秀結果' },
                        { key: 'team_rank', label: '玩家排名' },
                    ], mainTab, setMainTab)}
                </div>

                {foreignerLimit !== null && (
                    <div className="hidden shrink-0 items-center gap-1.5 rounded-lg border border-beige-300 bg-beige-100 px-2.5 py-1 text-[11px] lg:flex font-bold text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                        <span>外籍球員</span>
                        <span className={`text-xs ${foreignerCount >= foreignerLimit ? 'text-red-500' : 'text-slate-900 dark:text-white'}`}>{foreignerCount}</span>
                        <span className="text-slate-400">/</span>
                        <span className="text-xs text-slate-900 dark:text-white">{foreignerLimit}</span>
                        {foreignerCount >= foreignerLimit && (
                            <span className="ml-1 animate-pulse rounded border border-red-500/40 bg-red-500/10 px-1 text-[10px] font-black text-red-500">已達上限</span>
                        )}
                    </div>
                )}
            </div>

            {mainTab === 'players' && (
                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden lg:flex-row">
                    {/* 球員池 */}
                    <div className={`${CARD} flex min-w-0 flex-[3] flex-col overflow-hidden p-3 sm:p-4`}>
                        {/* 篩選列 */}
                        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
                            <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-black text-slate-900 dark:text-white">球員</span>
                                    <Dropdown data-testid="stat-window" className={SELECT_CLS} value={statWindow} onChange={e => setStatWindow(e.target.value)} title="球員數據與排名依此區間計算">
                                        <option value="2026 Season">2026 球季</option>
                                        <option value="2025 Season">2025 球季</option>
                                    </Dropdown>
                                    {statsLoading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-cyan-500 border-t-transparent" />}
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="flex rounded-lg border border-beige-300 bg-beige-200 p-0.5 dark:border-white/10 dark:bg-white/5">
                                        {[{ k: 'batter', label: '打者', cats: batterStatCategories }, { k: 'pitcher', label: '投手', cats: pitcherStatCategories }].map(opt => (
                                            <button
                                                key={opt.k}
                                                className={`rounded-md px-3 py-1 text-xs font-bold transition-colors ${filterType === opt.k ? 'bg-cyan-500 text-slate-950 shadow' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'}`}
                                                onClick={() => {
                                                    setFilterType(opt.k);
                                                    if (opt.cats.length > 0) setSortConfig({ key: opt.cats[0], direction: 'desc' });
                                                }}
                                            >{opt.label}</button>
                                        ))}
                                    </div>
                                    <button onClick={() => setShowLegend(true)} className={`${ICON_BTN} px-2.5 py-1.5 text-[11px] font-bold`}>名詞說明</button>
                                </div>
                            </div>

                            <div className="flex w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:w-auto sm:flex-wrap sm:pb-0 custom-scrollbar">
                                <input
                                    className={`${SELECT_CLS} w-36 transition-all sm:focus:w-52`}
                                    placeholder="搜尋球員或球隊…"
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                />
                                <Dropdown className={SELECT_CLS} value={filterTeam} onChange={e => setFilterTeam(e.target.value)}>
                                    <option value="All">所有球隊</option>
                                    {['中信兄弟', '統一獅', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹'].map(t => <option key={t} value={t}>{t}</option>)}
                                    <option value="FA">自由球員（無球隊）</option>
                                </Dropdown>
                                <Dropdown className={SELECT_CLS} value={filterPos} onChange={e => setFilterPos(e.target.value)}>
                                    <option value="All">所有守位</option>
                                    {getPosOptions().map(k => <option key={k} value={k}>{k}</option>)}
                                </Dropdown>
                                <Dropdown className={SELECT_CLS} value={filterIdentity} onChange={e => setFilterIdentity(e.target.value)}>
                                    <option value="All">本土＋外籍</option>
                                    <option value="Local">本土</option>
                                    <option value="Foreign">外籍</option>
                                </Dropdown>
                            </div>
                        </div>

                        {/* 清單 */}
                        <div className="custom-scrollbar relative min-h-0 flex-1 overflow-auto rounded-xl border border-beige-300 dark:border-white/10">
                            {filteredPlayers.length === 0 ? (
                                <div className="flex h-40 items-center justify-center text-sm text-slate-500">沒有符合條件的球員</div>
                            ) : isMobile ? (
                                <div className="divide-y divide-slate-100 dark:divide-white/5">
                                    {visiblePlayers.map(player => (
                                        <div key={player.player_id} className="p-3">
                                            <div className="flex items-center gap-2.5">
                                                <PlayerAvatar player={player} size="h-9 w-9" textSize="text-xs" />
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                                                        {renderRankTag(player.player_id)}
                                                        <span className="text-sm font-bold text-slate-900 dark:text-white">{player.name}</span>
                                                        <TeamChip team={player.team} />
                                                        {isForeignPlayer(player) && <ForeignChip />}
                                                    </div>
                                                    <div className="text-[11px] text-slate-500">{filterPositions(player)} ・ 持有率 {player.roster_percentage ?? 0}%</div>
                                                </div>
                                                {renderQueueStar(player, true)}
                                                {renderDraftButton(player)}
                                            </div>
                                            <ScrollStrip className="mt-2 flex gap-1.5" data-testid="stat-strip">
                                                {currentStatCats.map(cat => {
                                                    const isForced = !baseStatCats.includes(cat);
                                                    const rank = !isForced && cpblStatRankings[String(player.player_id)]?.[getStatAbbr(cat).toLowerCase()];
                                                    return (
                                                        <div key={cat} className="flex min-w-[2.5rem] shrink-0 flex-col items-center rounded-md bg-beige-200/80 px-1.5 py-1 dark:bg-slate-800/70">
                                                            <span className="text-[9px] font-semibold leading-none text-slate-500">{getStatAbbr(cat)}</span>
                                                            <span className={`mt-0.5 font-mono text-[11px] font-bold leading-tight ${isForced ? 'text-slate-500' : 'text-slate-800 dark:text-slate-200'}`}>{renderStat(getPlayerStat(player.player_id, cat), cat)}</span>
                                                            {rank && rank <= 15 && <span className="font-sans text-[9px] font-black leading-none text-amber-500">{getOrdinal(rank)}</span>}
                                                        </div>
                                                    );
                                                })}
                                            </ScrollStrip>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <table className="w-full border-collapse text-left">
                                    <thead className="sticky top-0 z-10 bg-beige-300/80 text-[11px] font-bold text-slate-700 shadow-sm dark:bg-slate-800 dark:text-slate-200">
                                        <tr>
                                            <th className="w-[7.5rem] min-w-[7.5rem] p-2" />
                                            <th className="min-w-[56px] cursor-pointer p-2 text-center transition-colors hover:text-slate-900 dark:hover:text-white" onClick={() => handleSort('rank')}>
                                                <span title="依所選數據區間與聯盟計分項目，把各項 Z 分數加總後的排名" className="inline-flex items-center justify-center gap-1">排名{sortConfig.key === 'rank' && <span>{sortConfig.direction === 'asc' ? '▲' : '▼'}</span>}</span>
                                            </th>
                                            <th className="min-w-[250px] p-2">球員</th>
                                            <th className="min-w-[64px] cursor-pointer p-2 text-center transition-colors hover:text-slate-900 dark:hover:text-white" onClick={() => handleSort('roster_percentage')}>
                                                <span className="inline-flex items-center justify-center gap-1">持有率{sortConfig.key === 'roster_percentage' && <span>{sortConfig.direction === 'asc' ? '▲' : '▼'}</span>}</span>
                                            </th>
                                            {currentStatCats.map(cat => (
                                                <th key={cat} className="min-w-[44px] cursor-pointer p-2 text-center transition-colors hover:text-slate-900 dark:hover:text-white" onClick={() => handleSort(cat)}>
                                                    <span className="inline-flex items-center justify-center gap-1">{getStatAbbr(cat)}{sortConfig.key === cat && <span>{sortConfig.direction === 'asc' ? '▲' : '▼'}</span>}</span>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visiblePlayers.map(player => {
                                            const showOriginalName = player.original_name && player.original_name !== player.name;
                                            return (
                                                <tr key={player.player_id} className="border-b border-beige-200 transition-colors even:bg-beige-200/50 hover:bg-amber-200/50 dark:border-white/5 dark:even:bg-transparent dark:hover:bg-cyan-500/5">
                                                    <td className="p-2 text-center">{renderDraftButton(player)}</td>
                                                    <td className="p-2 text-center text-sm font-bold text-slate-800 dark:text-slate-100">{playerRankings[player.player_id] || '-'}</td>
                                                    <td className="p-2">
                                                        <div className="flex items-center gap-3">
                                                            <PlayerAvatar player={player} size="h-10 w-10" textSize="text-sm" />
                                                            <div className="flex min-w-0 flex-col">
                                                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                                                    <span className="text-sm font-bold text-slate-900 dark:text-white">{player.name}</span>
                                                                    <span className="text-xs text-slate-500">{filterPositions(player)}</span>
                                                                    <TeamChip team={player.team} />
                                                                    {isForeignPlayer(player) && <ForeignChip />}
                                                                    {renderQueueStar(player)}
                                                                </div>
                                                                {showOriginalName && <span className="text-[10px] text-slate-500">{player.original_name}</span>}
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="p-2 text-center text-sm font-bold text-slate-500">{player.roster_percentage ?? 0}%</td>
                                                    {currentStatCats.map(cat => {
                                                        const val = getPlayerStat(player.player_id, cat);
                                                        const isForced = !baseStatCats.includes(cat);
                                                        const rank = !isForced && cpblStatRankings[String(player.player_id)]?.[getStatAbbr(cat).toLowerCase()];
                                                        return (
                                                            <td key={cat} className={`relative p-2 text-center font-mono text-xs ${isForced ? 'text-slate-500' : 'text-slate-800 dark:text-slate-200'}`}>
                                                                <div className="w-full text-center">{renderStat(val, cat)}</div>
                                                                {rank && rank <= 15 && (
                                                                    <div className="absolute inset-x-0 bottom-0.5 font-sans text-[11px] font-black leading-none tracking-wide text-amber-500">{getOrdinal(rank)}</div>
                                                                )}
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            )}
                            {filteredPlayers.length > visibleCount && (
                                <div className="p-3 text-center">
                                    <button onClick={() => setVisibleCount(c => c + 60)} className={`${ICON_BTN} px-4 py-2 text-xs font-bold`}>
                                        顯示更多（{visibleCount} / {filteredPlayers.length}）
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 右側面板（桌面） */}
                    <div className="hidden min-w-[300px] flex-1 flex-col gap-3 lg:flex lg:max-w-[360px]">
                        <div className={`${CARD} flex flex-col overflow-hidden transition-all duration-300 ${isSidebarHistoryOpen ? (isSidebarTeamOpen ? 'h-1/2' : 'flex-1') : 'h-[52px] flex-none shrink-0'}`}>
                            <div className="flex items-center justify-between border-b border-beige-300 px-3 py-2 dark:border-white/10">
                                {renderTabs([{ key: 'history', label: '近期選秀' }, { key: 'future', label: '後續順位' }], sidebarTab, setSidebarTab, 'sm')}
                                {collapseButton(isSidebarHistoryOpen, () => setSidebarHistoryOpen(!isSidebarHistoryOpen))}
                            </div>
                            {isSidebarHistoryOpen && (
                                <div className="custom-scrollbar flex-1 space-y-1.5 overflow-y-auto p-3">
                                    {sidebarTab === 'history' ? (
                                        <>
                                            {recentPicks.length === 0 && <div className="py-4 text-center text-sm text-slate-500">還沒有人選秀</div>}
                                            {recentPicks.map(renderPickRow)}
                                        </>
                                    ) : (
                                        <>
                                            {upcomingPicks.length === 0 && <div className="py-4 text-center text-sm text-slate-500">沒有後續順位了</div>}
                                            {upcomingPicks.map(renderUpcomingRow)}
                                        </>
                                    )}
                                </div>
                            )}
                        </div>

                        <div className={`${CARD} flex flex-col overflow-hidden transition-all duration-300 ${isSidebarTeamOpen ? (isSidebarHistoryOpen ? 'h-1/2' : 'flex-1') : 'h-[52px] flex-none shrink-0'}`}>
                            <div className="flex items-center justify-between border-b border-beige-300 px-3 py-2 dark:border-white/10">
                                {renderTabs([{ key: 'team', label: '我的隊伍' }, { key: 'queue', label: '願望清單' }, { key: 'roster', label: '陣容' }], activeTab, setActiveTab, 'sm')}
                                {collapseButton(isSidebarTeamOpen, () => setSidebarTeamOpen(!isSidebarTeamOpen))}
                            </div>
                            {isSidebarTeamOpen && (
                                <div className="custom-scrollbar flex-1 space-y-1.5 overflow-y-auto p-3">
                                    {activeTab === 'team' ? (
                                        <>
                                            {myTeam.length === 0 && <div className="py-4 text-center text-sm text-slate-500">你的隊伍還沒有球員</div>}
                                            {myTeam.map(renderTeamPlayer)}
                                        </>
                                    ) : activeTab === 'queue' ? (
                                        <>
                                            {queue.length === 0 && (
                                                <div className="py-4 text-center text-xs italic leading-relaxed text-slate-500">
                                                    時間到時，願望清單裡的球員會自動幫你選秀。<br />用箭頭調整順序。
                                                </div>
                                            )}
                                            {queue.map((item, i) => renderQueueItem(item, i))}
                                        </>
                                    ) : (
                                        <div className="space-y-1.5">
                                            {withExtraBench(Object.keys(rosterPositions)
                                                .filter(slot => !isNaSlotLabel(slot))
                                                .flatMap(slot => {
                                                    const count = rosterPositions[slot];
                                                    return Array.from({ length: count }).map((_, idx) => (count > 1 ? `${slot}${idx + 1}` : slot));
                                                }), draftRosterAssignments)
                                                .map(slotKey => {
                                                        const slot = slotKey.replace(/\d+$/, '');
                                                        const assignment = getAssignedPlayer(slotKey);
                                                        return (
                                                            <div key={slotKey} className="flex items-center gap-2 rounded-xl border border-beige-300 bg-beige-200/70 p-2 dark:border-white/10 dark:bg-white/5">
                                                                <span className="w-10 shrink-0 rounded-md bg-cyan-500/10 py-1 text-center text-[11px] font-black text-cyan-700 dark:text-cyan-300">{slot}</span>
                                                                {assignment ? (
                                                                    <>
                                                                        <PlayerAvatar player={assignment} size="h-8 w-8" textSize="text-xs" />
                                                                        <div className="min-w-0 flex-1">
                                                                            <div className="flex items-center gap-1 truncate text-sm font-bold text-slate-900 dark:text-white">
                                                                                {renderRankTag(assignment.player_id)}
                                                                                <span className="truncate">{assignment.name}</span>
                                                                            </div>
                                                                            <div className="mt-0.5 flex items-center gap-1">
                                                                                <TeamChip team={assignment.team} />
                                                                                {isForeignPlayer(assignment) && <ForeignChip />}
                                                                                <span className="text-[10px] text-slate-500">{filterPositions(assignment)}</span>
                                                                            </div>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <span className="text-xs italic text-slate-400">Empty</span>
                                                                )}
                                                            </div>
                                                        );
                                                })}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 我的陣容：把選到的球員指定到守位 */}
            {mainTab === 'roster' && (
                <div className={`${CARD} min-h-0 flex-1 overflow-auto p-4 sm:p-5`}>
                    <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-2">
                        <h2 className="hidden text-lg font-black text-slate-900 dark:text-white lg:block">我的陣容（{draftRosterAssignments.length}）</h2>
                        <button onClick={() => setShowLegend(true)} className={`${ICON_BTN} px-2.5 py-1 text-[11px] font-bold`}>名詞說明</button>
                        {renderWindowSelect('roster-window')}
                    </div>
                    <p className="mb-4 text-xs text-slate-500">選到的球員會自動排位：盡量先發，放不下的都放板凳（BN，沒有人數限制）。</p>

                    {renderRosterGroups(false)}
                </div>
            )}

            {/* 聯盟陣容：看其他玩家 */}
            {mainTab === 'league_rosters' && (
                <div className={`${CARD} min-h-0 flex-1 overflow-auto p-4 sm:p-5`}>
                    <div className="mb-4 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
                        <div className="order-2 flex flex-wrap items-center gap-2 lg:order-none lg:gap-4">
                            <h2 className="hidden text-lg font-black text-slate-900 dark:text-white lg:block">聯盟陣容</h2>
                            <div className="hidden text-xs text-slate-500 lg:block">查看其他玩家的陣容指定</div>
                            {foreignerLimit !== null && (
                                <div className="flex items-center gap-1.5 rounded-lg border border-beige-300 bg-beige-200/70 px-3 py-1 dark:border-white/10 dark:bg-white/5">
                                    <span className="text-[10px] font-bold text-slate-500">外籍球員</span>
                                    <span className={`text-sm font-black ${(managerForeignerCounts[String(viewingManagerId)] || 0) >= foreignerLimit ? 'text-red-500' : 'text-cyan-600 dark:text-cyan-300'}`}>{managerForeignerCounts[String(viewingManagerId)] || 0}</span>
                                    <span className="text-[10px] text-slate-400">/</span>
                                    <span className="text-sm text-slate-500">{foreignerLimit}</span>
                                </div>
                            )}
                            <button onClick={() => setShowLegend(true)} className={`${ICON_BTN} px-2.5 py-1 text-[11px] font-bold`}>名詞說明</button>
                            {renderWindowSelect('league-roster-window')}
                        </div>
                        <Dropdown
                            className={`${SELECT_CLS} order-1 w-full !py-2.5 !text-base font-bold lg:order-none lg:w-auto lg:min-w-[200px] lg:!py-2 lg:!text-sm lg:font-normal`}
                            value={viewingManagerId || ''}
                            onChange={(e) => setViewingManagerId(e.target.value)}
                        >
                            {members.map(m => (
                                <option key={m.manager_id} value={m.manager_id}>
                                    {m.nickname} {m.manager_id === myManagerId ? '（你）' : ''}
                                </option>
                            ))}
                        </Dropdown>
                    </div>

                    {viewingLoading ? (
                        <div className="flex h-64 flex-col items-center justify-center">
                            <div className="mb-4 h-10 w-10 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
                            <div className="animate-pulse text-sm text-slate-500">載入陣容中…</div>
                        </div>
                    ) : (
                        <>
                            {viewingTeam && viewingTeam.filter(p => !viewingRosterAssignments.some(a => a.player_id === p.player_id)).length > 0 && (
                                <div className="mb-5 border-b border-slate-200 pb-5 dark:border-white/10">
                                    <h3 className="mb-3 text-sm font-black text-slate-800 dark:text-slate-100">尚未指定位置的球員（{viewingTeam.filter(p => !viewingRosterAssignments.some(a => a.player_id === p.player_id)).length}）</h3>
                                    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                                        {viewingTeam.filter(p => !viewingRosterAssignments.some(a => a.player_id === p.player_id)).map(player => renderUnassignedCard(player, null))}
                                    </div>
                                </div>
                            )}
                            {renderRosterGroups(true)}
                        </>
                    )}
                </div>
            )}

            {/* 選秀結果：依輪次（格子／列表）、依球隊 */}
            {mainTab === 'results' && (
                <div className={`${CARD} min-h-0 flex-1 overflow-auto p-4 sm:p-5`}>
                    <DraftResults
                        picks={allPicks}
                        positions={allPositions}
                        rosterPositions={rosterPositions}
                        members={members}
                        myManagerId={myManagerId}
                        currentPickNumber={draftState?.currentPick?.pick_number}
                        TeamChip={TeamChip}
                        loading={picksLoading}
                    />
                </div>
            )}

            {/* 玩家排名：每位玩家已選球員的各項 Z 分數加總，和其他玩家比較 */}
            {mainTab === 'team_rank' && (
                <div className={`${CARD} min-h-0 flex-1 overflow-auto p-4 sm:p-5`}>
                    <TeamRankings leagueId={leagueId} myManagerId={myManagerId} picksCount={draftState?.picks?.length ?? 0} defaultWindow={statWindow} />
                </div>
            )}

            {/* 手機：選秀紀錄 */}
            {mainTab === 'picks' && (
                <div className={`${CARD} min-h-0 flex-1 overflow-auto p-4 lg:hidden`}>
                    <div className="mb-3 border-b border-slate-200 pb-2 dark:border-white/10">
                        {renderTabs([{ key: 'history', label: '近期選秀' }, { key: 'future', label: '後續順位' }], sidebarTab, setSidebarTab, 'sm')}
                    </div>
                    <div className="space-y-1.5">
                        {sidebarTab === 'history' ? (
                            <>
                                {recentPicks.length === 0 && <div className="py-4 text-center text-sm text-slate-500">還沒有人選秀</div>}
                                {recentPicks.map(renderPickRow)}
                            </>
                        ) : (
                            <>
                                {upcomingPicks.length === 0 && <div className="py-4 text-center text-sm text-slate-500">沒有後續順位了</div>}
                                {upcomingPicks.map(renderUpcomingRow)}
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* 手機：願望清單 */}
            {mainTab === 'queue' && (
                <div className={`${CARD} min-h-0 flex-1 space-y-2 overflow-auto p-4 lg:hidden`}>
                    <h3 className="mb-1 text-lg font-black text-slate-900 dark:text-white">願望清單</h3>
                    {queue.length === 0 && (
                        <div className="py-4 text-center text-xs italic leading-relaxed text-slate-500">
                            時間到時，願望清單裡的球員會自動幫你選秀。<br />用箭頭調整順序。
                        </div>
                    )}
                    {queue.map((item, i) => renderQueueItem(item, i))}
                </div>
            )}

            <style jsx global>{`
                .custom-scrollbar::-webkit-scrollbar { width: 6px; height: 6px; }
                .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
                .custom-scrollbar::-webkit-scrollbar-thumb { background: var(--sb-thumb); border-radius: 3px; }
                .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: var(--sb-thumb-hover); }
                .scrollbar-hide::-webkit-scrollbar { display: none; }
                .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
            `}</style>
        </div>
    );
}
