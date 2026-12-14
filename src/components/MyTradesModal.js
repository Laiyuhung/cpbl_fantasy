import Dropdown from '@/components/Dropdown'
import { useState, useEffect } from 'react';
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell';
import PlayerAvatar from '@/components/PlayerAvatar';
import { formatStatDisplayValue } from '@/lib/shared/statDisplayFormat';
import { notify } from '@/lib/client/notice';
import { isForeigner } from '@/lib/shared/playerStatus'

export default function MyTradesModal({ isOpen, onClose, leagueId, managerId, members = [] }) {
    const [trades, setTrades] = useState([]);
    const [loading, setLoading] = useState(false);
    const [processingAction, setProcessingAction] = useState(null); // 'tradeId-action'
    const [timeWindow, setTimeWindow] = useState('2027 Season');
    const [settings, setSettings] = useState({ roster_positions: {}, batter_stat_categories: [], pitcher_stat_categories: [] });
    const [viewerRole, setViewerRole] = useState('member');
    const [tradeReviewSetting, setTradeReviewSetting] = useState('League votes');
    const [tradeRejectPercentage, setTradeRejectPercentage] = useState('50%');
    const [totalMemberCount, setTotalMemberCount] = useState(0);
    const [vetoConfirmId, setVetoConfirmId] = useState(null);
    const [validationError, setValidationError] = useState(null);

    // Fetch trades when modal opens or timeWindow changes
    useEffect(() => {
        if (isOpen && leagueId && managerId) {
            fetchTrades();
        }
    }, [isOpen, leagueId, managerId, timeWindow]);

    const fetchTrades = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/trade/pending?league_id=${leagueId}&manager_id=${managerId}&time_window=${encodeURIComponent(timeWindow)}`);
            const data = await res.json();
            if (data.success) {
                setTrades(data.trades);
                if (data.settings) {
                    setSettings(data.settings);
                }
                if (data.viewer_role) setViewerRole(data.viewer_role);
                if (data.trade_review) setTradeReviewSetting(data.trade_review);
                if (data.trade_reject_percentage) setTradeRejectPercentage(data.trade_reject_percentage);
                if (data.total_member_count) setTotalMemberCount(data.total_member_count);
            }
        } catch (error) {
            console.error('Failed to fetch trades:', error);
        } finally {
            setLoading(false);
        }
    };

    const validateAcceptRoster = async (trade) => {
        // Fetch current rosters for both parties
        try {
            const [initRes, recRes] = await Promise.all([
                fetch(`/api/league/${leagueId}/roster?manager_id=${trade.initiator_manager_id}`),
                fetch(`/api/league/${leagueId}/roster?manager_id=${trade.recipient_manager_id}`)
            ]);
            const initData = await initRes.json();
            const recData = await recRes.json();

            if (!initData.success || !recData.success) {
                return '無法取得陣容資料，無法驗證這筆交易。';
            }

            const initRoster = initData.roster || [];
            const recRoster = recData.roster || [];

            // Helper to calculate limits
            const checkRosterLimits = (currentRoster, incomingPlayers, outgoingPlayers, sideName) => {
                const incomingIds = incomingPlayers.map(p => p.player_id);
                const outgoingIds = outgoingPlayers.map(p => p.player_id);

                // 1. Filter out outgoing players
                let projectedRoster = currentRoster.filter(p => !outgoingIds.includes(p.player_id));

                // 2. Add incoming players (Assume they go to BN for safety, unless we want to be smarter)
                // However, detailed validation logic in PlacePage uses BN assumption for checking Total Limit.
                // For Active Limit, we only count non-NA/Minor slots.
                // Incoming players are NEW to the roster, so they don't have a slot yet.
                // We must assume they TAKE UP A SLOT.
                // If the user has empty active slots, they might go there.
                // If full, they go to BN.
                // The safest check for "Active Limit" is:
                // Count current Active players (excluding outgoing).
                // Incoming players are assumed ACTIVE (BN is active) for the purpose of limit checking?
                // Wait, if I receive a player, he goes to BN (or Empty).
                // BN counts towards Active Limit?
                // Let's look at PlayersPage logic:
                // "Active Limit" counts all positions EXCEPT NA, Minor, DL, IL.
                // BN IS an active position.
                // So incoming players (assigned to BN by default) WILL count towards Active Limit.

                const newPlayers = incomingPlayers.map(p => ({
                    ...p,
                    position: 'BN' // Default to BN (Active)
                }));

                projectedRoster = [...projectedRoster, ...newPlayers];

                // Check Limits
                const rosterConfig = settings.roster_positions || {};

                // A. Total Limit
                const totalLimit = Object.values(rosterConfig).reduce((sum, count) => sum + count, 0);
                if (projectedRoster.length > totalLimit) {
                    return `${sideName} 的名單人數會超過上限（${projectedRoster.length}/${totalLimit}）`;
                }

                // B. Active Limit
                // Active = All slots except NA/Minor/DL/IL
                const activeLimit = Object.entries(rosterConfig)
                    .filter(([key]) => !['NA', 'MINOR', 'DL', 'IL'].includes(key.toUpperCase()))
                    .reduce((sum, [_, count]) => sum + count, 0);

                const activeCount = projectedRoster.filter(p => {
                    const pos = (p.position || '').toUpperCase();
                    return !['NA', 'MINOR', 'DL', 'IL'].includes(pos);
                }).length;

                if (activeCount > activeLimit) {
                    return `${sideName} 的 Active 名單人數會超過上限（${activeCount}/${activeLimit}）`;
                }

                // C. Foreigner Limits
                const foreignerOnTeamLimit = parseInt(settings.foreigner_on_team_limit) || 999;
                const foreignerActiveLimit = parseInt(settings.foreigner_active_limit) || 999;

                const foreigners = projectedRoster.filter(p => isForeigner(p));
                const foreignerCount = foreigners.length;

                if (foreignerCount > foreignerOnTeamLimit) {
                    return `${sideName} 的外籍球員名單人數會超過上限（${foreignerCount}/${foreignerOnTeamLimit}）`;
                }

                const activeForeigners = foreigners.filter(p => {
                    const pos = (p.position || '').toUpperCase();
                    return !['NA', 'MINOR', 'DL', 'IL'].includes(pos);
                });
                const activeForeignerCount = activeForeigners.length;

                if (activeForeignerCount > foreignerActiveLimit) {
                    return `${sideName} 的外籍球員先發人數會超過上限（${activeForeignerCount}/${foreignerActiveLimit}）`;
                }

                return null;
            };

            // Resolve nicknames for error messages
            const initMember = members.find(m => m.manager_id === trade.initiator_manager_id);
            const recMember = members.find(m => m.manager_id === trade.recipient_manager_id);
            const initNick = trade.initiator?.nickname || initMember?.nickname || trade.initiator?.name || '發起方';
            const recNick = trade.recipient?.nickname || recMember?.nickname || trade.recipient?.name || '接收方';

            // Check Initiator (receives recipient_players, loses initiator_players)
            const initError = checkRosterLimits(initRoster, trade.recipient_players, trade.initiator_players, initNick);
            if (initError) return initError;

            // Check Recipient (receives initiator_players, loses recipient_players)
            const recError = checkRosterLimits(recRoster, trade.initiator_players, trade.recipient_players, recNick);
            if (recError) return recError;

            return null; // Valid

        } catch (e) {
            console.error(e);
            return '驗證時發生錯誤';
        }
    };

    const handleAction = async (tradeId, action) => {
        if (processingAction) return;
        setProcessingAction(`${tradeId}-${action}`);

        if (action === 'accept') {
            const trade = trades.find(t => t.id === tradeId);
            if (trade) {
                const error = await validateAcceptRoster(trade);
                if (error) {
                    setValidationError(error);
                    setProcessingAction(null);
                    return;
                }
            }
        }

        try {
            const res = await fetch('/api/trade/respond', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    trade_id: tradeId,
                    action,
                    manager_id: managerId
                })
            });
            const data = await res.json();
            if (data.success) {
                // Remove trade from list or refresh
                fetchTrades();
            } else {
                notify({ type: 'error', title: '操作失敗', message: data.error });
            }
        } catch (error) {
            console.error('Action error:', error);
            notify({ type: 'error', title: '操作失敗', message: '系統發生錯誤，請稍後再試' });
        } finally {
            setProcessingAction(null);
        }
    };

    const handleVeto = (tradeId) => {
        setVetoConfirmId(tradeId);
    };

    const executeVeto = async () => {
        if (!vetoConfirmId || processingAction) return;
        setProcessingAction(`${vetoConfirmId}-veto`);

        try {
            const res = await fetch('/api/trade/veto', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    trade_id: vetoConfirmId,
                    manager_id: managerId
                })
            });
            const data = await res.json();
            if (data.success) {
                // Refresh to update votes
                fetchTrades();
                setVetoConfirmId(null);
            } else {
                notify({ type: 'error', title: '否決失敗', message: data.error });
            }
        } catch (error) {
            console.error('Veto error:', error);
            notify({ type: 'error', title: '否決失敗', message: '系統發生錯誤，請稍後再試' });
        } finally {
            setProcessingAction(null);
        }
    };

    const getStatAbbr = (cat) => {
        const matches = cat.match(/\(([^)]+)\)/g);
        return matches ? matches[matches.length - 1].replace(/[()]/g, '') : cat;
    };

    const getStatKey = (cat) => {
        return getStatAbbr(cat).toLowerCase();
    };

    const filterPositions = (player) => {
        let positionList = player.position;
        if (!positionList) return 'NA';

        const positions = positionList.split(',').map(p => p.trim());
        const validPositions = positions.filter(pos => {
            return settings.roster_positions && settings.roster_positions[pos] > 0;
        });

        return validPositions.filter((p) => p !== 'NA').join(', ') || '—'; // 守位字串裡不放「NA」（那是二軍格的名稱）；沒有任何可放的守位就顯示「—」
    };

    const renderStats = (player) => {
        const stats = player.stats || {};
        const isPitcher = player.batter_or_pitcher === 'pitcher';
        const originalCategories = isPitcher ? settings.pitcher_stat_categories : settings.batter_stat_categories;

        if (!originalCategories) return null;

        // 一定要顯示 AB／IP（沒列在計分項目裡就補上，並用較淡的顏色）
        let categories = [...originalCategories];
        if (isPitcher) {
            if (!categories.some(c => c.includes('(IP)'))) {
                categories.unshift('Innings Pitched (IP)');
            }
        } else {
            if (!categories.some(c => c.includes('(AB)'))) {
                categories.unshift('At Bats (AB)');
            }
        }

        return (
            <div className="mt-1.5 flex flex-wrap gap-1">
                {categories.map(cat => {
                    const key = getStatKey(cat);
                    const abbr = getStatAbbr(cat);
                    const raw = stats[key] !== undefined && stats[key] !== null ? stats[key] : '-';
                    const val = formatStatDisplayValue(raw, abbr);
                    const isAdded = (isPitcher && cat.includes('(IP)') && !originalCategories.includes(cat)) ||
                        (!isPitcher && cat.includes('(AB)') && !originalCategories.includes(cat));
                    const empty = val === '-' || val === 0 || val === '0';

                    return (
                        <div key={cat} className="flex min-w-[2rem] flex-col items-center rounded-md bg-slate-100 px-1.5 py-1 dark:bg-slate-900/60">
                            <span className="text-[9px] font-semibold leading-none text-slate-500 dark:text-slate-500">{abbr}</span>
                            <span className={`mt-0.5 font-mono text-[11px] font-bold leading-none ${empty ? 'text-slate-400 dark:text-slate-600' : isAdded ? 'text-slate-500 dark:text-slate-400' : 'text-cyan-700 dark:text-cyan-300'}`}>
                                {val}
                            </span>
                        </div>
                    );
                })}
            </div>
        );
    };

    if (!isOpen) return null;

    const TIME_WINDOW_OPTIONS = [
        ['today', '今天'], ['yesterday', '昨天'], ['last_7', '近 7 天'], ['last_14', '近 14 天'], ['last_30', '近 30 天'],
        ['2027 Season', '2027 球季'], ['2027 Spring Training', '2027 春訓'], ['2026 Season', '2026 球季']
    ];

    const statusChip = (status) => {
        if (status === 'accepted') return ['已接受', 'border-emerald-300 bg-emerald-100 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'];
        if (status === 'processed') return ['已執行', 'border-emerald-300 bg-emerald-100 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'];
        if (status === 'pending') return ['待回應', 'border-amber-300 bg-amber-100 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'];
        const labels = { rejected: '已拒絕', cancelled: '已取消', canceled: '已取消', vetoed: '已否決', expired: '已過期',
            'cancelled - Major on NA': '已取消：陣容有一軍球員放在 NA 格',
            'cancelled - roster limit exceeded': '已取消：陣容超過上限',
            'cancelled - ownership changed': '已取消：球員持有人已改變','auto canceled - deadline past': '已取消：已過交易截止日' };
        return [labels[status] || String(status).toUpperCase(), 'border-red-300 bg-red-100 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300'];
    };

    const dateTime = (value) => new Date(value).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

    const renderSide = (title, players, tone) => (
        <div className={`flex-1 rounded-xl border p-2.5 ${tone === 'out' ? 'border-sky-200 bg-sky-50 dark:border-sky-500/20 dark:bg-sky-500/5' : 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/20 dark:bg-emerald-500/5'}`}>
            <div className={`mb-2 border-b pb-1.5 text-xs font-bold ${tone === 'out' ? 'border-sky-200 text-sky-700 dark:border-sky-500/20 dark:text-sky-300' : 'border-emerald-200 text-emerald-700 dark:border-emerald-500/20 dark:text-emerald-300'}`}>
                {title}（{players?.length || 0}）
            </div>
            <div className="space-y-3">
                {players?.map(p => (
                    <div key={p.player_id}>
                        <div className="flex items-center gap-2">
                            <PlayerAvatar player={p} size="h-8 w-8" textSize="text-xs" />
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-bold text-slate-900 dark:text-white">{p.name}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">{p.team} · {filterPositions(p)}</div>
                            </div>
                        </div>
                        {renderStats(p)}
                    </div>
                ))}
            </div>
        </div>
    );

    return (
        <>
            <ModalShell
                isOpen={isOpen}
                onClose={onClose}
                title="交易"
                subtitle="進行中與近期的交易申請"
                zIndex="z-[100000]"
            >
                <div className="mb-4 flex items-center justify-end gap-2">
                    <span className="text-xs text-slate-500 dark:text-slate-400">顯示區間</span>
                    <Dropdown
                        value={timeWindow}
                        onChange={(e) => setTimeWindow(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/30 dark:border-white/10 dark:bg-slate-800 dark:text-white"
                    >
                        {TIME_WINDOW_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </Dropdown>
                </div>

                <div className="space-y-4">
                    {loading ? (
                        <div className="flex justify-center p-8">
                            <div className="h-10 w-10 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
                        </div>
                    ) : trades.length === 0 ? (
                        <div className="rounded-xl border-2 border-dashed border-slate-200 py-10 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">這個區間沒有交易紀錄</div>
                    ) : (
                        trades.map(trade => {
                            const isInitiator = trade.initiator_manager_id === managerId;
                            const isRecipient = trade.recipient_manager_id === managerId;

                            // 暱稱：優先用後端帶回來的，其次用成員清單
                            const initMember = members.find(m => m.manager_id === trade.initiator_manager_id);
                            const recMember = members.find(m => m.manager_id === trade.recipient_manager_id);
                            const initNick = trade.initiator?.nickname || initMember?.nickname || trade.initiator?.name || '未知';
                            const recNick = trade.recipient?.nickname || recMember?.nickname || trade.recipient?.name || '未知';
                            const [statusLabel, statusTone] = statusChip(trade.status);

                            return (
                                <div key={trade.id} className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-white/[0.03]">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                        <div className="flex items-center gap-2">
                                            <span className="font-bold text-slate-900 dark:text-white">{initNick}</span>
                                            <span className="text-slate-400">⇌</span>
                                            <span className="font-bold text-slate-900 dark:text-white">{recNick}</span>
                                        </div>
                                        <div className="text-xs text-slate-500 dark:text-slate-400">{dateTime(trade.updated_at || trade.created_at)}</div>
                                    </div>

                                    <div className="flex flex-col gap-3 sm:flex-row">
                                        {renderSide(
                                            isInitiator ? '你送出' : isRecipient ? '你收到' : `${recNick} 收到`,
                                            trade.initiator_players, 'out')}
                                        {renderSide(
                                            isInitiator ? '你收到' : isRecipient ? '你送出' : `${initNick} 收到`,
                                            trade.recipient_players, 'in')}
                                    </div>

                                    <div className="flex items-center justify-end gap-2">
                                        {trade.status === 'processed' && trade.updated_at && (
                                            <span className="text-[11px] text-slate-500 dark:text-slate-400">執行時間：{dateTime(trade.updated_at)}</span>
                                        )}
                                        <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${statusTone}`}>{statusLabel}</span>
                                    </div>

                                    {trade.status === 'pending' && (
                                        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-white/5">
                                            {isInitiator ? (
                                                <button
                                                    onClick={() => handleAction(trade.id, 'cancel')}
                                                    disabled={!!processingAction}
                                                    className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    {processingAction === `${trade.id}-cancel` ? '處理中…' : '取消申請'}
                                                </button>
                                            ) : (
                                                <>
                                                    <button
                                                        onClick={() => handleAction(trade.id, 'reject')}
                                                        disabled={!!processingAction}
                                                        className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
                                                    >
                                                        {processingAction === `${trade.id}-reject` ? '處理中…' : '拒絕'}
                                                    </button>
                                                    <button
                                                        onClick={() => handleAction(trade.id, 'accept')}
                                                        disabled={!!processingAction}
                                                        className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                                                    >
                                                        {processingAction === `${trade.id}-accept` ? '處理中…' : '接受交易'}
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    )}

                                    {/* 已接受的交易：可以投否決票 */}
                                    {trade.status === 'accepted' && tradeReviewSetting !== 'No review' && (
                                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/5">
                                            <div className="text-xs text-slate-500 dark:text-slate-400">
                                                若否決票數不足，預計在 {new Date(new Date(trade.accepted_at).getTime() + 48 * 60 * 60 * 1000).toLocaleString('zh-TW', { hour12: false })} 執行
                                            </div>
                                            {(() => {
                                                const hasVoted = (trade.veto_votes || []).includes(managerId);
                                                const voteCount = (trade.veto_votes || []).length;

                                                // 誰可以投票
                                                let canVote = false;
                                                if (tradeReviewSetting === 'League votes') {
                                                    canVote = true; // 所有玩家
                                                } else if (tradeReviewSetting === 'Commissioner reviews') {
                                                    canVote = viewerRole === 'Commissioner';
                                                }

                                                if (!canVote) return null;

                                                // 否決門檻
                                                let vetoTargetDisplay = '';
                                                if (tradeReviewSetting === 'League votes') {
                                                    const percentage = parseFloat(tradeRejectPercentage) || 50;
                                                    const target = Math.ceil((totalMemberCount || 0) * (percentage / 100));
                                                    vetoTargetDisplay = ` / ${target}`;
                                                }

                                                return (
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-xs text-slate-500 dark:text-slate-400">否決票：{voteCount}{vetoTargetDisplay}</span>
                                                        <button
                                                            onClick={() => handleVeto(trade.id)}
                                                            disabled={hasVoted || !!processingAction}
                                                            className={`rounded-lg border px-3 py-1 text-xs font-bold transition-colors ${hasVoted
                                                                ? 'cursor-default border-slate-300 bg-slate-100 text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400'
                                                                : 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20'
                                                                }`}
                                                        >
                                                            {hasVoted ? '已投否決' : '投否決票'}
                                                        </button>
                                                    </div>
                                                );
                                            })()}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
            </ModalShell>

            {/* 確認投否決票 */}
            <ModalShell
                isOpen={Boolean(vetoConfirmId)}
                onClose={() => setVetoConfirmId(null)}
                title="確認投否決票"
                maxWidth="max-w-sm"
                zIndex="z-[100060]"
                footer={
                    <div className="flex justify-end gap-2">
                        <button onClick={() => setVetoConfirmId(null)} className={MODAL_GHOST_BTN} disabled={!!processingAction}>取消</button>
                        <button onClick={executeVeto} className="inline-flex min-w-[7rem] items-center justify-center rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-red-900/20 transition-colors hover:bg-red-500 disabled:opacity-50" disabled={!!processingAction}>
                            {processingAction ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : '確認否決'}
                        </button>
                    </div>
                }
            >
                <div className="text-center">
                    <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-500/10 text-3xl">🗳️</div>
                    <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                        確定要對這筆交易投<span className="font-bold text-red-600 dark:text-red-400">否決票</span>嗎？
                        <br />當否決票數達到門檻，這筆交易就會被取消。
                    </p>
                </div>
            </ModalShell>

            {/* 交易檢查未通過 */}
            <ModalShell
                isOpen={Boolean(validationError)}
                onClose={() => setValidationError(null)}
                title="交易檢查未通過"
                maxWidth="max-w-sm"
                zIndex="z-[100060]"
                footer={<div className="flex justify-end"><button onClick={() => setValidationError(null)} className={MODAL_PRIMARY_BTN}>知道了</button></div>}
            >
                <div className="text-center">
                    <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/10 text-3xl">⚠️</div>
                    <p className="whitespace-pre-line text-sm leading-relaxed text-slate-600 dark:text-slate-300">{validationError}</p>
                </div>
            </ModalShell>
        </>
    );
}
