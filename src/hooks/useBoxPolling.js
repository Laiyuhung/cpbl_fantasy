'use client';
// 官網數據模式的更新：不用 Realtime，改成前端主動抓，頻率和後台爬官網一致（賽前 5／比賽中 3／賽後 5／卡住 15 分鐘；
// 同時有多場比賽就取最小的間隔）。每一輪先問 /api/cpbl/box-cadence（很輕，只讀資料庫）取得現在的節奏與資料庫最近一次爬取時間，
// 有新資料才 tick +1，呼叫端把 tick 放進 effect 依賴就會重新抓資料。沒有進行中的比賽時完全不輪詢，只設一個計時器在下一場的賽前窗口開始時醒來（沒有下一場就不設）。
// 頁面在背景時不抓，回到分頁馬上補一輪。
import { useEffect, useRef, useState } from 'react';

const LAG_MS = 20 * 1000;       // 爬完後再等一下才抓，確保資料已寫進資料庫
const JITTER_MAX_MS = 15 * 1000; // 每個客戶端固定的隨機錯開（掛載時抽一次）：避免所有人在同一秒一起重抓（#240）
const MIN_DELAY_MS = 15 * 1000; // 兩輪之間至少隔多久
const RETRY_MS = 60 * 1000;     // 問節奏失敗時多久再試

/** @returns {{ tick: number, status: 'off'|'connecting'|'polling'|'down', lastAt: number|null, intervalSec: number|null, phase: string|null }}
 *  lastAt＝最近一次更新的時間（ms）：開啟時第一次載入、之後每次發現資料庫有新資料而重抓 */
export default function useBoxPolling(enabled) {
    const [tick, setTick] = useState(0);
    const [status, setStatus] = useState('off');
    const [lastAt, setLastAt] = useState(null);
    const [cadence, setCadence] = useState({ intervalSec: null, phase: null });
    const seenRef = useRef(undefined); // 上次看到的資料庫爬取時間；undefined＝還沒問過

    useEffect(() => {
        if (!enabled) { setStatus('off'); return undefined; }
        let stopped = false;
        let timer = null;
        const jitter = Math.random() * JITTER_MAX_MS;
        seenRef.current = undefined;
        setLastAt(Date.now()); // 剛開啟時呼叫端會抓第一次資料，算第一次更新
        setStatus('connecting');

        const schedule = (ms) => { clearTimeout(timer); timer = setTimeout(cycle, Math.max(MIN_DELAY_MS, ms)); };
        async function cycle() {
            if (stopped) return;
            if (document.visibilityState !== 'visible') { schedule(RETRY_MS); return; } // 背景分頁不抓，回到前景時 onVisible 會補一輪
            try {
                const res = await fetch('/api/cpbl/box-cadence', { cache: 'no-store' });
                const c = await res.json();
                if (stopped) return;
                if (!c?.success) throw new Error('cadence');
                setCadence({ intervalSec: c.intervalSec, phase: c.phase });
                setStatus('polling');
                const fetchedAt = c.fetchedAt || null;
                if (seenRef.current !== undefined && fetchedAt !== seenRef.current) { setTick((t) => t + 1); setLastAt(Date.now()); }
                seenRef.current = fetchedAt;
                if (!c.active) { // 沒有進行中的比賽：不輪詢，只在下一場賽前窗口開始時醒來一次
                    const wakeMs = c.wakeAt ? Date.parse(c.wakeAt) - Date.now() : null;
                    clearTimeout(timer);
                    if (wakeMs !== null) timer = setTimeout(cycle, Math.max(MIN_DELAY_MS, wakeMs + LAG_MS + jitter));
                    return;
                }
                // 對齊後台：下一次爬取時間＋一點延遲；對不上（爬蟲慢了）就照間隔
                const nextMs = c.nextAt ? Date.parse(c.nextAt) + LAG_MS - Date.now() : null;
                schedule(nextMs !== null && nextMs > 0 && nextMs <= c.intervalSec * 1000 + LAG_MS ? nextMs + jitter : c.intervalSec * 1000);
            } catch {
                if (stopped) return;
                setStatus('down');
                schedule(RETRY_MS);
            }
        }
        const onVisible = () => { if (document.visibilityState === 'visible') cycle(); };
        document.addEventListener('visibilitychange', onVisible);
        cycle();
        return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); };
    }, [enabled]);

    return { tick, status, lastAt, intervalSec: cadence.intervalSec, phase: cadence.phase };
}
