import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';
import PlayerAvatar from '@/components/PlayerAvatar';
import { isWaiverClosed, WAIVER_CLOSED_TEXT } from '@/lib/shared/waiver';
import { isTradeDeadlinePassed as isDeadlinePassed } from '@/lib/shared/tradeDeadline';
import { isForeigner } from '@/lib/shared/playerStatus'

// 時間區間（資料庫的值）與顯示名稱
const TIME_WINDOWS = [
    'Today',
    'Yesterday',
    'Last 7 Days',
    'Last 14 Days',
    'Last 30 Days',
    '2027 Season',
    '2027 Spring Training',
    '2026 Season',
];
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
const SEASON_WINDOW = '2027 Season';

// ── 資料抓取：一支 API 回傳設定、數據、名次、近期比賽；結果在瀏覽器快取 45 秒 ──
const DETAIL_TTL_MS = 45 * 1000;
const detailCache = new Map();
const detailInflight = new Map();

const detailKey = (leagueId, player) => `${leagueId}:${player.player_id}`;

export function prefetchPlayerDetail(leagueId, player) {
    if (!leagueId || !player?.player_id) return Promise.resolve(null);
    const key = detailKey(leagueId, player);
    const cached = detailCache.get(key);
    if (cached && Date.now() - cached.at < DETAIL_TTL_MS) return Promise.resolve(cached.data);
    if (detailInflight.has(key)) return detailInflight.get(key);

    const params = new URLSearchParams({ player_id: player.player_id });
    if (player.batter_or_pitcher) params.set('type', player.batter_or_pitcher);
    if (player.team) params.set('team', player.team);
    const request = fetch(`/api/league/${leagueId}/player-detail?${params}`)
        .then((res) => res.json())
        .then((data) => {
            if (data?.success) detailCache.set(key, { at: Date.now(), data });
            return data;
        })
        .finally(() => detailInflight.delete(key));
    detailInflight.set(key, request);
    return request;
}

// 滑鼠移到球員名字上才預取：停留超過 180 ms 才送出，快速掃過一整排不會每列都打一個請求
let hoverTimer = null
export const hoverPrefetch = {
  enter(leagueId, player) {
    clearTimeout(hoverTimer)
    hoverTimer = setTimeout(() => prefetchPlayerDetail(leagueId, player), 180)
  },
  leave() { clearTimeout(hoverTimer) },
}

// 今天的先發名單（所有球員共用，快取 60 秒）
let startingCache = { at: 0, date: '', data: null };
async function fetchStartingStatus(date) {
    if (startingCache.data && startingCache.date === date && Date.now() - startingCache.at < 60 * 1000) return startingCache.data;
    const res = await fetch(`/api/starting-status?date=${date}`);
    const data = await res.json();
    if (data?.success) startingCache = { at: Date.now(), date, data };
    return data?.success ? data : null;
}

const getTodayTW = () => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = (t) => parts.find((p) => p.type === t)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
};

const parseStatKey = (cat) => {
    const matches = cat.match(/\(([^)]+)\)/g);
    return matches ? matches[matches.length - 1].replace(/[()]/g, '') : cat;
};

const formatFpValue = (value) => {
    if (value === null || value === undefined || value === '-') return '-';
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed.toFixed(2) : '-';
};
const formatRankValue = (rank) => (Number.isFinite(rank) ? `#${rank}` : '-');

export default function PlayerDetailModal({
    isOpen,
    onClose,
    player,
    leagueId,
    // Transaction Props (optional - if provided, enables action buttons)
    myManagerId,
    ownership,          // { manager_id, status } for this player
    leagueStatus,       // 'in season', 'post-draft & pre-season', etc.
    tradeEndDate,
    seasonYear,
    isPlayerLocked,     // Boolean: is this player locked in a pending trade?
    isDropLockedByGameStart, // Boolean: is drop locked because game has started and player is in active lineup?
    isManagerEliminated, // Boolean: is the current manager eliminated?
    onAdd,              // (player, isWaiver) => void
    onDrop,             // (player) => void
    onTrade,            // (player, ownerManagerId) => void
    // Watch Props (optional)
    isWatched,          // Boolean: is this player in watchlist?
    onToggleWatch,      // (player, isCurrentlyWatched) => void
}) {
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [watchLoading, setWatchLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('split');
    const [startingStatus, setStartingStatus] = useState({
        lineupByPlayerId: {},
        lineupTeams: new Set(),
        pitcherPlayerIds: new Set(),
    });

    const isPitcher = player?.batter_or_pitcher === 'pitcher' || ['SP', 'RP', 'P'].includes(player?.position);
    const currentLeagueOwnership = !ownership
        ? null
        : !leagueId || !ownership.league_id || String(ownership.league_id) === String(leagueId)
            ? ownership
            : null;

    // 開啟（或換球員）時載入資料；有快取就立刻顯示
    useEffect(() => {
        if (!isOpen || !player?.player_id) return;
        let cancelled = false;
        setActiveTab('split');
        setError('');
        const cached = leagueId ? detailCache.get(detailKey(leagueId, player)) : null;
        if (cached && Date.now() - cached.at < DETAIL_TTL_MS) {
            setDetail(cached.data);
            setLoading(false);
            return;
        }
        setDetail(null);
        setLoading(true);
        prefetchPlayerDetail(leagueId, player)
            .then((data) => {
                if (cancelled) return;
                if (data?.success) setDetail(data);
                else setError(data?.error || '無法載入數據');
            })
            .catch(() => { if (!cancelled) setError('載入數據時發生錯誤'); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    // 依賴球員 id 而不是整個 player 物件：呼叫端（例如 /roster）每次渲染都會傳新物件，不能因此重抓或重設分頁
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, player?.player_id, leagueId]);

    // 先發狀態不影響表格，晚一點到也沒關係
    useEffect(() => {
        if (!isOpen || !player?.player_id) return;
        let cancelled = false;
        fetchStartingStatus(getTodayTW())
            .then((data) => {
                if (cancelled || !data) return;
                setStartingStatus({
                    lineupByPlayerId: data.lineup_by_player_id || {},
                    lineupTeams: new Set(data.lineup_teams || []),
                    pitcherPlayerIds: new Set((data.pitcher_player_ids || []).map(String)),
                });
            })
            .catch(() => { });
        return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, player?.player_id]);

    // 按 Esc 關閉
    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, onClose]);

    if (!isOpen || !player) return null;

    const settings = detail?.settings;
    const batterCats = settings?.batter_stat_categories || [];
    const pitcherCats = settings?.pitcher_stat_categories || [];
    const displayCats = (() => {
        const cats = isPitcher ? pitcherCats : batterCats;
        const forced = isPitcher ? 'Innings Pitched (IP)' : 'At Bats (AB)';
        const refAbbr = isPitcher ? 'IP' : 'AB';
        return cats.some((c) => parseStatKey(c) === refAbbr) ? cats : [forced, ...cats];
    })();
    const isFantasyPoints = settings?.scoring_type === 'Head-to-Head Fantasy Points';
    const abbreviations = [...(isFantasyPoints ? ['FP'] : []), ...displayCats.map(parseStatKey)];
    const dataByWindow = (isPitcher ? detail?.pitching : detail?.batting) || {};
    const splitRanks = detail?.ranks || {};
    const recentGames = detail?.recentGames || [];
    const seasonRank = splitRanks[SEASON_WINDOW];
    const seasonStats = dataByWindow[SEASON_WINDOW];

    // 沒出賽的區間整排都顯示「-」（不會有的欄位是 -、有的欄位是 0 或 .000）
    const hasPlayed = (stats) => ['gp', 'ab', 'pa', 'app', 'out', 'tbf'].some((k) => Number(stats?.[k]) > 0);
    const cellValue = (abbr, source) => {
        if (source && !hasPlayed(source)) return '-';
        if (source && abbr !== 'FP' && isInfiniteRate(abbr, source)) return 'INF';
        const raw = source ? (source[abbr.toLowerCase()] ?? source[abbr]) : null;
        return abbr === 'FP' ? formatFpValue(raw) : formatStatDisplayValue(raw, abbr);
    };
    const cellTone = (abbr, shown) => {
        const empty = shown === '-' || shown === 0 || shown === '0';
        if (abbr === 'FP') return 'text-amber-500 dark:text-amber-300 font-black';
        if (empty) return 'text-slate-400 dark:text-slate-600';
        if (abbr === 'AB' || abbr === 'IP') return 'text-slate-500 dark:text-slate-400';
        return 'text-cyan-700 dark:text-cyan-300';
    };

    const teamColor = (() => {
        switch (player.team) {
            case '統一獅': return 'text-orange-500 dark:text-orange-400';
            case '富邦悍將': return 'text-blue-500 dark:text-blue-400';
            case '台鋼雄鷹': return 'text-green-600 dark:text-green-400';
            case '味全龍': return 'text-red-500 dark:text-red-400';
            case '樂天桃猿': return 'text-rose-500 dark:text-rose-400';
            case '中信兄弟': return 'text-yellow-600 dark:text-yellow-400';
            default: return !player.team ? 'text-lime-500 dark:text-lime-400' : 'text-slate-500 dark:text-slate-400';
        }
    })();
    const teamAbbr = (() => {
        switch (player.team) {
            case '統一獅': return 'UL';
            case '富邦悍將': return 'FG';
            case '樂天桃猿': return 'RM';
            case '中信兄弟': return 'B';
            case '味全龍': return 'W';
            case '台鋼雄鷹': return 'TSG';
            default: return player.team || 'FA';
        }
    })();
    // 守位只列出「這個聯盟有設的位置」（roster_positions 數量 > 0，且不含 NA）；讀取中先不顯示，避免先閃出聯盟沒有的守位
    const rawPositionStr = player.position_list || player.position || (isPitcher ? 'P' : 'Util');
    const leaguePositions = detail?.settings?.roster_positions;
    const positionStr = leaguePositions
        ? (rawPositionStr.split(',').map((p) => p.trim()).filter((p) => p && p !== 'NA' && Number(leaguePositions[p]) > 0).join(', ') || '—')
        : (loading ? '…' : rawPositionStr);


    // 今日比賽資訊（標頭用）
    const renderGameInfo = () => {
        const g = player.game_info;
        if (!g) return <span className="text-xs text-slate-500 dark:text-slate-400">今日無賽事</span>;
        if (g.is_postponed) return <span className="font-mono text-xs font-bold text-red-500">PPD</span>;
        const side = g.is_home ? 'vs' : '@';
        if (g.away_team_score != null && g.home_team_score != null) {
            const mine = g.is_home ? g.home_team_score : g.away_team_score;
            const theirs = g.is_home ? g.away_team_score : g.home_team_score;
            const result = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
            const tone = result === 'W' ? 'text-green-500' : result === 'L' ? 'text-red-500' : 'text-cyan-500';
            return (
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    <span className={`font-bold ${tone}`}>{mine}:{theirs} {result}</span> {side} {g.opponent}
                </span>
            );
        }
        const time = g.time ? new Date(g.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : 'TBD';
        return <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{time} {side} {g.opponent}</span>;
    };

    // ── 表格 ──
    const thBase = 'sticky top-0 z-10 whitespace-nowrap bg-slate-100 dark:bg-slate-800 px-3 py-2.5 text-center text-[11px] font-black tracking-wider';
    const stickyCell = 'sticky left-0 z-[5] whitespace-nowrap border-r border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 px-3 py-2.5 text-left text-sm font-semibold text-slate-700 dark:text-slate-200';

    const renderSkeleton = () => (
        <div className="animate-pulse space-y-2" aria-label="載入中">
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-16 rounded-xl bg-slate-200 dark:bg-white/5" />)}
            </div>
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-9 rounded-lg bg-slate-200/70 dark:bg-white/5" />)}
        </div>
    );

    const renderSplitTable = () => (
        <>
            <div className="overflow-auto rounded-xl border border-slate-200 dark:border-white/10 max-h-[46vh]" style={{ WebkitOverflowScrolling: 'touch' }}>
                <table className="w-full min-w-max border-collapse text-sm">
                    <thead>
                        <tr>
                            <th className={`${thBase} !left-0 !z-20 !text-left text-slate-500 dark:text-slate-400`}>區間</th>
                            <th className={`${thBase} text-cyan-600 dark:text-cyan-300`}>排名</th>
                            {abbreviations.map((abbr) => (
                                <th key={abbr} className={`${thBase} ${abbr === 'FP' ? 'text-amber-500 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>{abbr}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {TIME_WINDOWS.map((tw) => {
                            const stats = dataByWindow[tw];
                            return (
                                <tr key={tw} className={tw === SEASON_WINDOW ? 'bg-cyan-500/5' : 'hover:bg-slate-50 dark:hover:bg-white/5'}>
                                    <td className={stickyCell}>{WINDOW_LABELS[tw]}</td>
                                    <td className="whitespace-nowrap px-3 py-2.5 text-center font-mono text-sm font-black text-cyan-600 dark:text-cyan-300">{formatRankValue(splitRanks[tw])}</td>
                                    {!hasPlayed(stats) && (detail?.dnp?.[tw] || detail?.minor?.[tw]) ? (
                                        <td colSpan={abbreviations.length} data-testid={detail?.minor?.[tw] ? 'minor-cell' : 'dnp-cell'} className="whitespace-nowrap px-4 py-2.5 text-left text-sm font-bold sm:text-center text-slate-400 dark:text-slate-500">{detail?.minor?.[tw] ? '二軍' : '未上場'}</td>
                                    ) : abbreviations.map((abbr) => {
                                        const shown = cellValue(abbr, stats);
                                        return <td key={abbr} className={`whitespace-nowrap px-3 py-2.5 text-center font-mono text-sm ${cellTone(abbr, shown)}`}>{shown}</td>;
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </>
    );

    const renderRecentTable = () => (
        <div className="overflow-auto rounded-xl border border-slate-200 dark:border-white/10 max-h-[52vh]" style={{ WebkitOverflowScrolling: 'touch' }}>
            <table className="w-full min-w-max border-collapse text-sm">
                <thead>
                    <tr>
                        <th className={`${thBase} !left-0 !z-20 !text-left text-slate-500 dark:text-slate-400`}>日期</th>
                        {abbreviations.map((abbr) => (
                            <th key={abbr} className={`${thBase} ${abbr === 'FP' ? 'text-amber-500 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>{abbr}</th>
                        ))}
                    </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {recentGames.map((game, idx) => {
                        const dateStr = game.game_date ? new Date(game.game_date).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' }) : '-';
                        return (
                            <tr key={idx} className={`hover:bg-slate-50 dark:hover:bg-white/5 ${game.is_future ? 'opacity-60' : ''}`}>
                                <td className={stickyCell}>
                                    {dateStr} <span className="text-slate-400">{game.is_home ? 'vs' : '@'}</span> {game.opponent || ''}
                                    {game.is_future && <span className="ml-1.5 rounded bg-slate-200 dark:bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-500 dark:text-slate-400">未開賽</span>}
                                </td>
                                {game.did_not_play || game.in_minor ? (
                                    <td colSpan={abbreviations.length} data-testid={game.in_minor ? 'minor-cell' : 'dnp-cell'} className="whitespace-nowrap px-4 py-2.5 text-left text-sm font-bold sm:text-center text-slate-400 dark:text-slate-500">{game.in_minor ? '二軍' : '未上場'}</td>
                                ) : abbreviations.map((abbr) => {
                                    const raw = game[abbr];
                                    const noStats = game.is_future || game.has_stats === false;
                                    const shown = noStats ? '-' : abbr === 'FP' ? formatFpValue(raw) : formatStatDisplayValue(raw, abbr);
                                    return <td key={abbr} className={`whitespace-nowrap px-3 py-2.5 text-center font-mono text-sm ${cellTone(abbr, shown)}`}>{shown}</td>;
                                })}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );

    // 持有區間（例行賽）：每一段是誰持有、哪幾天，以及那段期間的數據；沒人持有 = 市場
    const renderOwnershipTable = () => {
        const periods = detail?.ownershipPeriods?.periods || [];
        const fmt = (iso) => {
            const [, m, d] = String(iso).split('-');
            return `${Number(m)}/${Number(d)}`;
        };
        const myId = myManagerId ? String(myManagerId) : null;
        return (
            <div className="overflow-auto rounded-xl border border-slate-200 dark:border-white/10 max-h-[52vh]" style={{ WebkitOverflowScrolling: 'touch' }}>
                <table className="w-full min-w-max border-collapse text-sm">
                    <thead>
                        <tr>
                            <th className={`${thBase} !left-0 !z-20 !text-left text-slate-500 dark:text-slate-400`}>持有者</th>
                            <th className={`${thBase} text-slate-500 dark:text-slate-400`}>區間</th>
                            <th className={`${thBase} text-slate-500 dark:text-slate-400`}>天數</th>
                            {abbreviations.map((abbr) => (
                                <th key={abbr} className={`${thBase} ${abbr === 'FP' ? 'text-amber-500 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>{abbr}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                        {periods.map((p, idx) => {
                            const days = Math.round((new Date(p.end) - new Date(p.start)) / 86400000) + 1;
                            const mine = myId && p.manager_id && String(p.manager_id) === myId;
                            return (
                                <tr key={idx} className={`hover:bg-slate-50 dark:hover:bg-white/5 ${p.owned ? '' : 'bg-slate-50/60 dark:bg-white/[0.02]'}`}>
                                    <td className={stickyCell}>
                                        {p.owned
                                            ? <span className={`inline-block max-w-[9rem] truncate align-bottom ${mine ? 'text-cyan-600 dark:text-cyan-300 font-black' : ''}`} title={p.nickname || ''}>{p.nickname || '未知'}{mine ? '（我）' : ''}</span>
                                            : <span className="text-slate-400 dark:text-slate-500">市場</span>}
                                    </td>
                                    <td className="whitespace-nowrap px-3 py-2.5 text-center font-mono text-xs text-slate-500 dark:text-slate-400">{fmt(p.start)}–{fmt(p.end)}</td>
                                    <td className="whitespace-nowrap px-3 py-2.5 text-center font-mono text-xs text-slate-500 dark:text-slate-400">{days}</td>
                                    {abbreviations.map((abbr) => {
                                        const raw = p.games > 0 ? p.stats?.[abbr] : null;
                                        const shown = p.games > 0 ? (abbr === 'FP' ? formatFpValue(raw) : formatStatDisplayValue(raw, abbr)) : '-';
                                        return <td key={abbr} className={`whitespace-nowrap px-3 py-2.5 text-center font-mono text-sm ${cellTone(abbr, shown)}`}>{shown}</td>;
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        );
    };

    // Watch button handler
    const handleWatchClick = async () => {
        if (!onToggleWatch || watchLoading) return;
        setWatchLoading(true);
        try {
            await onToggleWatch(player, isWatched);
        } finally {
            setWatchLoading(false);
        }
    };

    const renderWatchButton = () => {
        if (!onToggleWatch || !myManagerId) return null;
        return (
            <button
                onClick={handleWatchClick}
                disabled={watchLoading}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${isWatched
                    ? 'bg-amber-500 text-white hover:bg-amber-400'
                    : 'border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10'
                    }`}
                title={isWatched ? '取消關注' : '加入關注'}
            >
                <span className="text-base leading-none">{isWatched ? '★' : '☆'}</span>
                <span className="hidden sm:inline">{isWatched ? '已關注' : '關注'}</span>
            </button>
        );
    };

    // Transaction Helpers
    // 截止日當天還可以交易，過了當天就不行；用台灣日期判斷（和伺服器、資料庫一致）
    const isTradeDeadlinePassed = () => isDeadlinePassed(tradeEndDate);

    const renderActionButton = () => {
        if (!myManagerId || (!onAdd && !onDrop && !onTrade)) return null;

        // Check if manager is eliminated - disable all transaction buttons
        if (isManagerEliminated) {
            if (!currentLeagueOwnership) {
                return (
                    <div className="flex flex-col items-start gap-0.5">
                        <button
                            type="button"
                            disabled
                            className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold bg-green-600 text-white transition-all flex items-center gap-1 sm:gap-1.5 shadow-lg cursor-not-allowed opacity-50"
                            title="你已被淘汰，無法異動"
                            aria-disabled="true"
                        >
                            <span>FA</span>
                        </button>
                        <span className="text-[10px] font-semibold text-slate-400">你已被淘汰，無法異動</span>
                    </div>
                );
            }

            const status = currentLeagueOwnership.status?.toLowerCase();
            if (status === 'waiver') {
                return (
                    <div className="flex flex-col items-start gap-0.5">
                        <button
                            type="button"
                            disabled
                            className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold bg-yellow-500 text-white transition-all flex items-center gap-1 sm:gap-1.5 shadow-lg cursor-not-allowed opacity-50"
                            title="你已被淘汰，無法異動"
                            aria-disabled="true"
                        >
                            <span>Waiver</span>
                        </button>
                        <span className="text-[10px] font-semibold text-slate-400">你已被淘汰，無法異動</span>
                    </div>
                );
            }

            if (status === 'on team') {
                const isMine = currentLeagueOwnership.manager_id === myManagerId;
                if (!isMine) {
                    return (
                        <div className="flex flex-col items-start gap-0.5">
                            <button
                                type="button"
                                disabled
                                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white transition-all flex items-center gap-1.5 shadow-lg cursor-not-allowed opacity-50"
                                title="你已被淘汰，無法異動"
                                aria-disabled="true"
                            >
                                <span className="text-base">⇌</span> 交易
                            </button>
                            <span className="text-[10px] font-semibold text-slate-400">你已被淘汰，無法異動</span>
                        </div>
                    );
                }
                return (
                    <div className="flex flex-col items-start gap-0.5">
                        <button
                            type="button"
                            disabled
                            className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold bg-red-600 text-white transition-all flex items-center gap-1 sm:gap-1.5 shadow-lg cursor-not-allowed opacity-50"
                            title="你已被淘汰，無法異動"
                            aria-disabled="true"
                        >
                            <span>Drop</span>
                        </button>
                        <span className="text-[10px] font-semibold text-slate-400">你已被淘汰，無法異動</span>
                    </div>
                );
            }

            return null;
        }

        // No ownership = Free Agent (green + button)
        if (!currentLeagueOwnership) {
            if (!onAdd) return null;
            return (
                <button
                    type="button"
                    onClick={() => { onClose(); onAdd(player, false); }}
                    className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold bg-green-600 hover:bg-green-500 text-white transition-all flex items-center gap-1 sm:gap-1.5 shadow-lg"
                >
                    <span className="text-base">+</span>
                    <span className="hidden sm:inline">Add</span>
                </button>
            );
        }

        const status = currentLeagueOwnership.status?.toLowerCase();

        // Waiver status = yellow + button
        if (status === 'waiver') {
            if (!onAdd) return null;
            const waiverClosed = isWaiverClosed(currentLeagueOwnership.off_waiver);
            return (
                <button
                    type="button"
                    onClick={() => { onClose(); onAdd(player, true); }}
                    className={`px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold text-white transition-all flex items-center gap-1 sm:gap-1.5 shadow-lg ${waiverClosed ? 'bg-amber-700/60 opacity-90' : 'bg-yellow-500 hover:bg-yellow-400'}`}
                    title={waiverClosed ? WAIVER_CLOSED_TEXT : 'Claim via Waiver'}
                >
                    <span className="text-base">+</span>
                    <span className="hidden sm:inline">Waiver</span>
                </button>
            );
        }

        // On team
        if (status === 'on team') {
            // My player
            if (currentLeagueOwnership.manager_id === myManagerId) {
                // Check if locked in trade
                if (isPlayerLocked) {
                    return (
                        <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 text-slate-500 dark:bg-slate-600 dark:text-slate-400 flex items-center gap-1.5 cursor-not-allowed" title="Locked in pending trade">
                            🔒 Locked
                        </span>
                    );
                }
                // Check if drop is locked due to game started
                if (isDropLockedByGameStart) {
                    return (
                        <span className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 text-slate-500 dark:bg-slate-600 dark:text-slate-400 flex items-center gap-1.5 cursor-not-allowed" title="Cannot drop - game has started and player is in active lineup">
                            🔒 In Game
                        </span>
                    );
                }
                // Drop button
                if (!onDrop) return null;
                return (
                    <button
                        type="button"
                        onClick={() => { onClose(); onDrop(player); }}
                        className="px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-bold bg-red-600 hover:bg-red-500 text-white transition-all flex items-center gap-1 sm:gap-1.5 shadow-lg"
                        title="Drop Player"
                    >
                        <span className="text-base">−</span>
                        <span className="hidden sm:inline">Drop</span>
                    </button>
                );
            } else {
                // Other manager's player - Trade button
                if (isTradeDeadlinePassed() || !onTrade) return null;
                return (
                    <button
                        type="button"
                        onClick={() => { onClose(); onTrade(player, currentLeagueOwnership.manager_id); }}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white transition-all flex items-center gap-1.5 shadow-lg"
                        title="提出交易"
                    >
                        <span className="text-base">⇌</span> 交易
                    </button>
                );
            }
        }

        return null;
    };

    // Render player badges (DR, NR, NA, F)
    const renderBadges = () => {
        const badges = [];
        if (isForeigner(player)) {
            badges.push(<span key="f" title="Foreign Player" className="w-6 h-6 flex items-center justify-center rounded-full bg-cyan-100 text-cyan-800 border border-cyan-500/60 dark:bg-cyan-500/20 dark:text-cyan-300 dark:border-cyan-500/30 text-xs font-bold">F</span>);
        }
        const status = (player.real_life_status || '').toUpperCase();
        if (status.includes('MN') || status.includes('MINOR') || status === 'NA') {
            badges.push(<span key="na" className="px-2 py-0.5 rounded text-xs font-bold bg-yellow-100 text-yellow-900 border border-yellow-600/60 dark:bg-yellow-500/20 dark:text-yellow-300 dark:border-yellow-500/30">NA</span>);
        }
        if (status.includes('DEREGISTERED') || status === 'DR' || status === 'D') {
            badges.push(<span key="dr" className="px-2 py-0.5 rounded text-xs font-bold bg-red-100 text-red-800 border border-red-500/60 dark:bg-red-500/20 dark:text-red-300 dark:border-red-500/30">DR</span>);
        }
        if (status.includes('UNREGISTERED') || status === 'NR') {
            badges.push(<span key="nr" className="px-2 py-0.5 rounded text-xs font-bold bg-red-100 text-red-800 border border-red-500/60 dark:bg-red-500/20 dark:text-red-300 dark:border-red-500/30">NR</span>);
        }
        return badges.length > 0 ? <div className="flex items-center gap-1.5 ml-2">{badges}</div> : null;
    };

    const renderStartingBadge = () => {
        if (!player?.player_id) return null;

        const playerType = (player.batter_or_pitcher || '').toLowerCase();
        const pid = String(player.player_id);

        if (playerType === 'batter' && startingStatus.lineupTeams.has(player.team)) {
            const battingNo = startingStatus.lineupByPlayerId[pid];
            if (battingNo) {
                return <span className="px-2 py-0.5 rounded text-xs font-bold bg-green-600 text-white">{battingNo}</span>;
            }
            return <span className="px-2 py-0.5 rounded text-xs font-bold bg-red-600 text-white">X</span>;
        }

        if (playerType === 'pitcher' && startingStatus.pitcherPlayerIds.has(pid)) {
            return <span className="px-2 py-0.5 rounded text-xs font-bold bg-green-600 text-white">V</span>;
        }

        return null;
    };


    // 用 portal 掛在 body 底下，避免被父層的 transform 影響位置
    if (typeof document === 'undefined') return null;

    return createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

            <div className="relative flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl">
                {/* 標頭：淺色是米色、深色維持深色 */}
                <div className="relative shrink-0 border-b border-beige-300 bg-beige-200 px-4 py-4 text-slate-900 dark:border-transparent dark:bg-slate-950 dark:text-white sm:px-6 sm:py-5">
                    <div className="pointer-events-none absolute -top-16 right-0 h-48 w-48 rounded-full bg-amber-400/25 blur-3xl dark:bg-cyan-500/20" />
                    <div className="relative flex items-start gap-3 sm:gap-4">
                        <PlayerAvatar player={player} size="h-14 w-14 sm:h-20 sm:w-20" textSize="text-2xl sm:text-3xl" className="!border-2 !border-cyan-400/40 shadow-lg" />
                        <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                    <h2 className="truncate text-xl sm:text-3xl font-black tracking-tight">{player.name}</h2>
                                    <span className="rounded-md bg-cyan-500/15 px-2 py-0.5 text-sm font-black text-cyan-700 dark:text-cyan-300" title={`${WINDOW_LABELS[SEASON_WINDOW]}名次`}>{loading ? '…' : formatRankValue(seasonRank)}</span>
                                    {renderBadges()}
                                </div>
                                <button onClick={onClose} aria-label="關閉" className="-mr-1 shrink-0 rounded-full p-1.5 text-slate-500 transition-colors hover:bg-black/5 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white">
                                    <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                </button>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-sm font-semibold">
                                {renderStartingBadge()}
                                <span className="rounded-md border border-beige-300 bg-beige-100 px-2 py-0.5 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-100">
                                    <span className={teamColor}>{teamAbbr}</span>
                                </span>
                                <span className="tracking-wide text-slate-600 dark:text-slate-300">{positionStr}</span>
                                {renderGameInfo()}
                            </div>

                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <span className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-xs font-bold text-cyan-800 dark:border-cyan-400/20 dark:text-cyan-200">
                                    持有率 {player.roster_percentage ?? 0}%
                                </span>
                                {renderWatchButton()}
                                {renderActionButton()}
                            </div>
                        </div>
                    </div>
                </div>

                {/* 內容 */}
                <div className="min-h-[46vh] flex-1 overflow-y-auto p-4 sm:min-h-0 sm:p-6">
                    <div className="mb-4 flex w-full rounded-xl bg-slate-100 p-1 dark:bg-white/5 sm:inline-flex sm:w-auto">
                        {[
                            { key: 'split', label: '分段數據' },
                            { key: 'recent', label: <>近期比賽<span className="hidden sm:inline">（{isPitcher ? 8 : 10}）</span></> }, // 手機版不顯示場數
                            { key: 'ownership', label: '持有區間' },
                        ].map((tab) => (
                            <button
                                key={tab.key}
                                onClick={() => setActiveTab(tab.key)}
                                className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-bold transition-colors sm:flex-none sm:px-4 ${activeTab === tab.key
                                    ? 'bg-cyan-500 text-slate-950 shadow'
                                    : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10'
                                    }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {loading ? renderSkeleton() : error ? (
                        <div className="flex h-40 items-center justify-center">
                            <div className="rounded-xl border border-red-200 dark:border-red-500/20 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>
                        </div>
                    ) : activeTab === 'split' ? renderSplitTable() : activeTab === 'ownership' ? (
                        (detail?.ownershipPeriods?.periods || []).length === 0
                            ? <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">例行賽還沒開始，或這個聯盟尚無賽程，沒有持有區間</div>
                            : (
                                <>
                                    {renderOwnershipTable()}
                                    <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">僅計例行賽；異動當天起算，沒人持有的期間顯示為「市場」。</p>
                                </>
                            )
                    ) : (
                        recentGames.length === 0
                            ? <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">目前沒有近期比賽資料</div>
                            : renderRecentTable()
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
