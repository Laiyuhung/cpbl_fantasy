import { useState, useEffect } from 'react';
import ModalShell from '@/components/ModalShell';
import PlayerAvatar from '@/components/PlayerAvatar';
import { waiverStatusText } from '@/lib/shared/waiver';
import { notify } from '@/lib/client/notice';
import ConfirmDialog from '@/components/ConfirmDialog';
import { errMsg } from '@/lib/client/clientError'

export default function WaiverModal({ isOpen, onClose, leagueId, managerId }) {
    const [claims, setClaims] = useState([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const [error, setError] = useState('');
    const [cancelTarget, setCancelTarget] = useState(null); // 要取消的申請（有值就顯示確認對話框）

    useEffect(() => {
        if (isOpen && leagueId && managerId) {
            fetchClaims();
        }
    }, [isOpen, leagueId, managerId]);

    // silent=true：背景更新，不顯示整頁載入中（移動順序、取消後用），畫面維持原樣
    const fetchClaims = async (silent = false) => {
        if (!silent) setLoading(true);
        setError('');
        try {
            const res = await fetch(`/api/waiver_claims/manage?league_id=${leagueId}&manager_id=${managerId}`);
            const data = await res.json();
            if (data.success) {
                setClaims(data.claims || []);
            } else {
                setError(data.error || '載入失敗');
            }
        } catch (err) {
            setError(errMsg(err));
        } finally {
            if (!silent) setLoading(false);
        }
    };

    const handleCancelClaim = async (claim) => {
        const claimId = claim.id;

        setProcessing(true);
        try {
            const res = await fetch(`/api/waiver_claims/manage`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ claim_id: claimId, manager_id: managerId })
            });
            const data = await res.json();
            if (data.success) {
                fetchClaims(true); // 背景重新載入（不關閉視窗、不顯示載入中）
                notify({
                    type: 'drop',
                    title: '已取消 Waiver 申請',
                    message: claim.player?.name ? `Add ${claim.player.name}` : undefined,
                    subtitle: claim.drop_player?.name ? `原本要 Drop：${claim.drop_player.name}` : undefined,
                }, 4500);
            } else {
                notify({ type: 'error', title: '取消失敗', message: data.error });
            }
        } catch (err) {
            notify({ type: 'error', title: '取消失敗', message: errMsg(err) });
        } finally {
            setProcessing(false);
            setCancelTarget(null);
        }
    };

    const handleMovePriority = async (claim, direction) => {
        // direction: -1 (up/promote), 1 (down/demote)
        // Find claims with SAME off_waiver date
        const sameDateClaims = claims.filter(c => c.status === 'pending' && c.off_waiver === claim.off_waiver).sort((a, b) => a.personal_priority - b.personal_priority);

        const currentIndex = sameDateClaims.findIndex(c => c.id === claim.id);
        if (currentIndex === -1) return;

        const targetIndex = currentIndex + direction;
        if (targetIndex < 0 || targetIndex >= sameDateClaims.length) return; // Out of bounds

        const targetClaim = sameDateClaims[targetIndex];

        // Swap priorities
        // Construct new order for this group
        const newOrder = sameDateClaims.map(c => ({ id: c.id, priority: c.personal_priority }));

        // Swap values in newOrder array
        const temp = newOrder[currentIndex].priority;
        newOrder[currentIndex].priority = newOrder[targetIndex].priority;
        newOrder[targetIndex].priority = temp;

        // 先在畫面上互換順序（樂觀更新），不用等伺服器回應
        const prevClaims = claims;
        setClaims(prev => prev.map(c => {
            if (c.id === claim.id) return { ...c, personal_priority: targetClaim.personal_priority };
            if (c.id === targetClaim.id) return { ...c, personal_priority: claim.personal_priority };
            return c;
        }));

        setProcessing(true);
        try {
            const res = await fetch(`/api/waiver_claims/manage`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    manager_id: managerId,
                    claims_order: newOrder
                })
            });
            const data = await res.json();
            if (data.success) {
                fetchClaims(true); // 背景同步一次，確認與伺服器一致
            } else {
                console.error(data.error);
                setClaims(prevClaims); // 失敗就還原畫面
                notify({ type: 'error', title: '調整順序失敗', message: '已還原成原本的順序' });
            }
        } catch (err) {
            console.error(err);
            setClaims(prevClaims);
            notify({ type: 'error', title: '調整順序失敗', message: '請稍後再試，已還原成原本的順序' });
        } finally {
            setProcessing(false);
        }
    };

    if (!isOpen) return null;

    // 依處理日期分組
    const groupedClaims = claims.reduce((acc, claim) => {
        const date = claim.off_waiver || '日期不明';
        if (!acc[date]) acc[date] = [];
        acc[date].push(claim);
        return acc;
    }, {});

    const statusInfo = (status) => ({
        text: waiverStatusText(status),
        cls: status === 'Success' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/15 text-red-700 dark:text-red-300',
    });

    const rankText = (r) => (r == null ? '-' : `#${r}`);
    const shortStatus = (status) => (status === 'Success' ? '成功' : statusInfo(status).text.replace('失敗：', '失敗・'));

    const arrowBtn = 'flex h-6 w-6 items-center justify-center rounded-md bg-slate-200 text-[10px] text-slate-700 transition-colors hover:bg-cyan-500 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-30 dark:bg-white/10 dark:text-slate-200';

    return (
        <>
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            title="Waiver 申請"
            subtitle="排好同一天的申請優先順序，系統會依序處理"
            footer={<div className="space-y-1 text-center text-xs text-slate-500 dark:text-slate-400"><p>申請會在解凍日當天台灣時間 00:00 起處理（每 10 分鐘檢查一次）；凌晨 1 點以後，沒有人申請的 Waiver 球員會轉成自由球員（FA）。</p><p className="text-amber-700 dark:text-amber-300">⚠ 執行 Waiver 時，若完成異動後你的陣容不符合規定（例如名單人數、Active 人數或洋將名額超過上限），這筆申請會自動略過並取消，不會中斷其他申請。</p></div>}
        >
            {loading ? (
                <div className="flex flex-col items-center justify-center gap-3 py-12 text-slate-500 dark:text-slate-400">
                    <div className="h-10 w-10 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
                    載入中…
                </div>
            ) : error ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{error}</div>
            ) : claims.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 py-12 text-center dark:border-white/10">
                    <span className="text-4xl opacity-60">📭</span>
                    <p className="font-bold text-slate-700 dark:text-slate-200">目前沒有進行中的 Waiver 申請</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">你送出的申請會顯示在這裡。</p>
                </div>
            ) : (
                <div className="space-y-5">
                    {Object.entries(groupedClaims).sort((a, b) => new Date(a[0]) - new Date(b[0])).map(([date, dateClaims]) => (
                        <div key={date} className="overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10">
                            <div className="flex items-center justify-between bg-slate-100 px-4 py-2 dark:bg-white/5">
                                <span className="text-sm font-bold text-slate-700 dark:text-slate-200">處理日期：{date}</span>
                                <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-xs font-bold text-cyan-700 dark:text-cyan-300">{dateClaims.length} 筆</span>
                            </div>
                            <div className="divide-y divide-slate-100 dark:divide-white/5">
                                {dateClaims.sort((a, b) => a.personal_priority - b.personal_priority).map((claim, index) => {
                                    const isPending = claim.status === 'pending';
                                    const pendingList = dateClaims.filter(c => c.status === 'pending');
                                    const isFirst = pendingList[0]?.id === claim.id;
                                    const isLast = pendingList[pendingList.length - 1]?.id === claim.id;
                                    // 同一位球員我送了好幾筆（例如不同的 Drop 對象），其中一筆成功後，其餘會被系統標成「順位低」，
                                    // 但其實不是輸給別人，而是同一球員只會成功一筆 → 另外說明，避免誤會
                                    const dupWon = claim.status === 'Fail (Low Priority)' && dateClaims.some(c => c.id !== claim.id && c.player_id === claim.player_id && c.status === 'Success');
                                    const st = isPending ? null : (dupWon
                                        ? { text: '失敗：已由你的另一筆申請取得此球員（同一球員只會成功一筆）', cls: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' }
                                        : statusInfo(claim.status));
                                    const firstOfPlayer = dateClaims.find(c => c.status !== 'pending' && c.player_id === claim.player_id)?.id === claim.id;
                                    return (
                                        <div key={claim.id}>
                                        <div className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03] sm:gap-4 sm:px-4">
                                            <div className="flex flex-col items-center gap-1">
                                                <div className="w-7 text-center text-xl font-black text-cyan-600/60 dark:text-cyan-400/60" title="優先順序">{claim.personal_priority}</div>
                                                {isPending && <div className="flex gap-1">
                                                    <button onClick={() => handleMovePriority(claim, -1)} disabled={isFirst || processing} className={arrowBtn} title="提高優先順序">▲</button>
                                                    <button onClick={() => handleMovePriority(claim, 1)} disabled={isLast || processing} className={arrowBtn} title="降低優先順序">▼</button>
                                                </div>}
                                            </div>

                                            <div className="min-w-0 flex-1">
                                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-2 dark:border-emerald-500/20 dark:bg-emerald-500/10">
                                                    {claim.player ? <PlayerAvatar player={claim.player} size="h-9 w-9" /> : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/20 font-bold text-emerald-600">+</span>}
                                                    <div className="min-w-0">
                                                        <div className="break-words text-sm font-bold text-slate-900 dark:text-white"><span className="mr-1 text-emerald-600 dark:text-emerald-400">Add</span>{claim.player ? claim.player.name : '未知球員'}</div>
                                                        <div className="text-xs text-slate-500 dark:text-slate-400">{claim.player ? claim.player.team : ''}</div>
                                                    </div>
                                                </div>

                                                {claim.drop_player ? (
                                                    <div className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 p-2 dark:border-red-500/20 dark:bg-red-500/10">
                                                        <PlayerAvatar player={claim.drop_player} size="h-9 w-9" />
                                                        <div className="min-w-0">
                                                            <div className="break-words text-sm font-bold text-slate-900 dark:text-white"><span className="mr-1 text-red-600 dark:text-red-400">Drop</span>{claim.drop_player.name}</div>
                                                            <div className="text-xs text-slate-500 dark:text-slate-400">{claim.drop_player.team}</div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center rounded-xl border border-dashed border-slate-200 p-2 text-xs italic text-slate-400 dark:border-white/10">不 Drop 球員</div>
                                                )}
                                            </div>
                                            {!isPending && (
                                                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                                                    <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${st.cls}`}>{st.text}</span>
                                                    <span className="text-xs text-slate-500 dark:text-slate-400" title="處理當下你的 Waiver 順位">Waiver 順位 <b className="text-slate-700 dark:text-slate-200">{rankText(claim.waiver_rank)}</b></span>
                                                </div>
                                            )}
                                            </div>

                                            {isPending ? <button
                                                onClick={() => setCancelTarget(claim)}
                                                disabled={processing}
                                                className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-500 transition-colors hover:border-red-400 hover:bg-red-500 hover:text-white disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-300"
                                            >
                                                <span>✕</span>
                                                <span className="hidden sm:inline">取消</span>
                                            </button> : null}
                                        </div>
                                        {!isPending && firstOfPlayer && !dupWon && (
                                            <details key={`${claim.id}-others`} className="bg-slate-50/60 px-4 py-2 text-xs dark:bg-white/[0.02]">
                                                <summary className="cursor-pointer select-none font-bold text-slate-600 dark:text-slate-300">
                                                    這位球員今天的其他申請（{claim.others?.length || 0} 位玩家）・我的 Waiver 順位 {rankText(claim.waiver_rank)}
                                                </summary>
                                                {claim.others && claim.others.length > 0 ? (
                                                    <ul className="mt-2 space-y-1">
                                                        {claim.others.map((o, i) => (
                                                            <li key={i} className="flex items-center justify-between gap-3 rounded-lg bg-white px-3 py-1.5 dark:bg-white/5">
                                                                <span className="truncate text-slate-700 dark:text-slate-200">{o.nickname}<span className="ml-2 text-slate-400">Waiver 順位 {rankText(o.waiver_rank)}</span></span>
                                                                <span className={`whitespace-nowrap font-bold ${o.status === 'Success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{shortStatus(o.status)}</span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                ) : <p className="mt-2 text-slate-500 dark:text-slate-400">沒有其他玩家申請這位球員。</p>}
                                                <p className="mt-2 text-slate-400">順位小的先處理；有人成功後，該玩家的順位會排到最後。{claim.waiver_rank == null && '較早的申請沒有記錄當時順位。'}</p>
                                            </details>
                                        )}
                                    </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </ModalShell>
        <ConfirmDialog
            open={!!cancelTarget}
            title="取消 Waiver 申請"
            confirmText="確定取消"
            cancelText="保留"
            tone="danger"
            busy={processing}
            onConfirm={() => cancelTarget && handleCancelClaim(cancelTarget)}
            onCancel={() => setCancelTarget(null)}
        >
            <div className="rounded-2xl bg-red-50 p-3 dark:bg-red-500/10">
                <div>確定要取消這筆申請嗎？</div>
                {cancelTarget && (
                    <div className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-bold text-emerald-700 dark:text-emerald-400">Add</span> {cancelTarget.player?.name || '未知球員'}
                        {cancelTarget.drop_player?.name && <> ・ <span className="font-bold text-red-600 dark:text-red-400">Drop</span> {cancelTarget.drop_player.name}</>}
                    </div>
                )}
            </div>
        </ConfirmDialog>
        </>
    );
}
