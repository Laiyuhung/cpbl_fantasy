import { useState, useEffect } from 'react';
import ModalShell from '@/components/ModalShell';
import PlayerAvatar from '@/components/PlayerAvatar';

export default function WaiverModal({ isOpen, onClose, leagueId, managerId }) {
    const [claims, setClaims] = useState([]);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (isOpen && leagueId && managerId) {
            fetchClaims();
        }
    }, [isOpen, leagueId, managerId]);

    const fetchClaims = async () => {
        setLoading(true);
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
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleCancelClaim = async (claimId) => {
        if (!confirm('確定要取消這筆 Waiver 申請嗎？')) return;

        setProcessing(true);
        try {
            const res = await fetch(`/api/waiver_claims/manage`, {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ claim_id: claimId, manager_id: managerId })
            });
            const data = await res.json();
            if (data.success) {
                fetchClaims(); // Reload to update list and priorities
            } else {
                alert(data.error || '取消失敗');
            }
        } catch (err) {
            alert(err.message);
        } finally {
            setProcessing(false);
        }
    };

    const handleMovePriority = async (claim, direction) => {
        // direction: -1 (up/promote), 1 (down/demote)
        // Find claims with SAME off_waiver date
        const sameDateClaims = claims.filter(c => c.off_waiver === claim.off_waiver).sort((a, b) => a.personal_priority - b.personal_priority);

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
                fetchClaims();
            } else {
                console.error(data.error);
                alert('調整順序失敗');
            }
        } catch (err) {
            console.error(err);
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

    const arrowBtn = 'flex h-6 w-6 items-center justify-center rounded-md bg-slate-200 text-[10px] text-slate-700 transition-colors hover:bg-cyan-500 hover:text-slate-950 disabled:cursor-not-allowed disabled:opacity-30 dark:bg-white/10 dark:text-slate-200';

    return (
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
                                    const isFirst = index === 0;
                                    const isLast = index === dateClaims.length - 1;
                                    return (
                                        <div key={claim.id} className="flex items-center gap-3 px-3 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03] sm:gap-4 sm:px-4">
                                            <div className="flex flex-col items-center gap-1">
                                                <div className="w-7 text-center text-xl font-black text-cyan-600/60 dark:text-cyan-400/60" title="優先順序">{claim.personal_priority}</div>
                                                <div className="flex gap-1">
                                                    <button onClick={() => handleMovePriority(claim, -1)} disabled={isFirst || processing} className={arrowBtn} title="提高優先順序">▲</button>
                                                    <button onClick={() => handleMovePriority(claim, 1)} disabled={isLast || processing} className={arrowBtn} title="降低優先順序">▼</button>
                                                </div>
                                            </div>

                                            <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
                                                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-2 dark:border-emerald-500/20 dark:bg-emerald-500/10">
                                                    {claim.player ? <PlayerAvatar player={claim.player} size="h-9 w-9" /> : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500/20 font-bold text-emerald-600">+</span>}
                                                    <div className="min-w-0">
                                                        <div className="truncate text-sm font-bold text-slate-900 dark:text-white"><span className="mr-1 text-emerald-600 dark:text-emerald-400">Add</span>{claim.player ? claim.player.name : '未知球員'}</div>
                                                        <div className="text-xs text-slate-500 dark:text-slate-400">{claim.player ? claim.player.team : ''}</div>
                                                    </div>
                                                </div>

                                                {claim.drop_player ? (
                                                    <div className="flex items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 p-2 dark:border-red-500/20 dark:bg-red-500/10">
                                                        <PlayerAvatar player={claim.drop_player} size="h-9 w-9" />
                                                        <div className="min-w-0">
                                                            <div className="truncate text-sm font-bold text-slate-900 dark:text-white"><span className="mr-1 text-red-600 dark:text-red-400">Drop</span>{claim.drop_player.name}</div>
                                                            <div className="text-xs text-slate-500 dark:text-slate-400">{claim.drop_player.team}</div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="flex items-center rounded-xl border border-dashed border-slate-200 p-2 text-xs italic text-slate-400 dark:border-white/10">不需要 Drop 球員</div>
                                                )}
                                            </div>

                                            <button
                                                onClick={() => handleCancelClaim(claim.id)}
                                                disabled={processing}
                                                className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-500 transition-colors hover:border-red-400 hover:bg-red-500 hover:text-white disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-300"
                                            >
                                                <span>✕</span>
                                                <span className="hidden sm:inline">取消</span>
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </ModalShell>
    );
}
