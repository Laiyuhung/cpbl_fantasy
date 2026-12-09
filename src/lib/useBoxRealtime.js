'use client';
// 官網數據模式的即時更新：資料庫新爬到比賽資料（cpbl_game_boxscores 有變動）時，由觸發器更新小訊號表 cpbl_box_updates，
// 這裡用 Supabase Realtime 訂閱它，收到就把 tick +1，呼叫端把 tick 放進 effect 依賴就會重新抓資料（和選秀室同一套連線方式）。
// 沒有連上 Realtime（或 SQL 還沒執行）時退回每 60 秒輪詢一次，不會因此停止更新。
import { useEffect, useRef, useState } from 'react';
import supabase from '@/lib/supabase';

const FALLBACK_POLL_MS = 60 * 1000;
const DEBOUNCE_MS = 400; // 一場比賽的資料常常連續寫入好幾次，合併成一次重抓

/** @returns {{ tick: number, status: 'off'|'connecting'|'live'|'down', lastAt: number|null }}  lastAt＝最近一次更新的時間（ms）：開啟時第一次載入、Realtime 推送、備援輪詢 */
export default function useBoxRealtime(enabled) {
    const [tick, setTick] = useState(0);
    const [status, setStatus] = useState('off');
    const [lastAt, setLastAt] = useState(null); // 最近一次更新：開啟時第一次載入、Realtime 推送、備援輪詢都算
    const statusRef = useRef('off');

    useEffect(() => {
        if (!enabled) { statusRef.current = 'off'; setStatus('off'); return undefined; }
        let debounce;
        const bump = () => { clearTimeout(debounce); debounce = setTimeout(() => { setTick((t) => t + 1); setLastAt(Date.now()); }, DEBOUNCE_MS); };
        const setBoth = (s) => { statusRef.current = s; setStatus(s); };
        let wasDown = false;
        setLastAt(Date.now()); // 剛開啟時呼叫端會抓第一次資料，算第一次更新
        setBoth('connecting');
        const channel = supabase
            .channel('cpbl-box-updates')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'cpbl_box_updates' }, bump)
            .subscribe((s) => {
                if (s === 'SUBSCRIBED') { setBoth('live'); if (wasDown) bump(); } // 斷線後重新連上才補抓：斷線期間可能漏掉訊號（第一次連上不用，呼叫端自己已經抓過）
                else if (s === 'CLOSED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') { wasDown = true; setBoth('down'); }
                else setBoth('connecting');
            });
        // 備援：沒有即時連線時每 60 秒重抓；回到分頁也補抓一次
        const poll = setInterval(() => { if (statusRef.current !== 'live') { setTick((t) => t + 1); setLastAt(Date.now()); } }, FALLBACK_POLL_MS);
        const onVisible = () => { if (document.visibilityState === 'visible') bump(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            clearTimeout(debounce);
            clearInterval(poll);
            document.removeEventListener('visibilitychange', onVisible);
            supabase.removeChannel(channel);
        };
    }, [enabled]);

    return { tick, status, lastAt };
}
