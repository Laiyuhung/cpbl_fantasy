'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { detectEnv } from '@/lib/pushClient'

// 教學：把網站加到主畫面（捷徑）並開啟推播通知。不需要登入就能看。
const PLATFORMS = [
  {
    id: 'ios', label: 'iPhone／iPad', note: '一定要用 Safari 操作，而且需要 iOS 16.4 以上。iPhone 一定要先加到主畫面才收得到推播。',
    steps: [
      '用 Safari 開啟 cpblfantasy.vercel.app 並登入（Chrome 等其他瀏覽器在 iPhone 上不能加到主畫面）。',
      '點螢幕下方中間的「分享」按鈕（方框加向上箭頭）。',
      '往下滑，點「加入主畫面」。',
      '名稱保持 CPBL Fantasy，點右上角「加入」。',
      '回到手機桌面，點剛剛出現的 ⚾ 圖示開啟（以後都從這個圖示進來；從 Safari 進來不能開推播）。',
      '在 App 裡點左側／上方的 🔔 → 上方「設定」→「開啟推播」，跳出視窗時選「允許」。',
      '按「送一則測試通知」，幾秒內手機會跳出通知就成功了。',
    ],
  },
  {
    id: 'android', label: 'Android', note: 'Chrome、Samsung Internet、Edge 都可以；不一定要加到主畫面也能收通知，但加了比較像 App。',
    steps: [
      '用 Chrome 開啟 cpblfantasy.vercel.app 並登入。',
      '點右上角「⋮」選單。',
      '點「安裝應用程式」或「加到主畫面」（不同版本字樣不同），再點「安裝」。',
      '桌面（或應用程式列表）會出現 ⚾ CPBL Fantasy 圖示，點它開啟。',
      '點 🔔 → 上方「設定」→「開啟推播」，跳出權限視窗時選「允許」。',
      '按「送一則測試通知」確認收得到。',
    ],
  },
  {
    id: 'desktop', label: '電腦（Chrome／Edge）', note: '不加捷徑也能收通知，但瀏覽器要開著（可以縮小在背景）；安裝成應用程式後有自己的視窗，比較不會被關掉。',
    steps: [
      '用 Chrome 或 Edge 開啟 cpblfantasy.vercel.app 並登入。',
      '（選用）網址列右側會出現「安裝」圖示（螢幕加向下箭頭），點它再按「安裝」，桌面就會有捷徑，之後直接開啟。',
      '點導覽列的 🔔 → 上方「設定」→「開啟推播」，網址列旁跳出視窗時選「允許」。',
      '按「送一則測試通知」，右下角（Mac 是右上角）會跳出通知。',
      'Mac 的 Safari 也支援：選單「檔案 → 加入 Dock」，再照上面步驟開啟推播。',
    ],
  },
]

const FAQ = [
  ['沒有收到通知', ['先按設定裡的「送一則測試通知」確認這台裝置是通的。', '手機有開「勿擾模式」或「專注模式」時通知會被收起來；也檢查「設定 → 通知 → CPBL Fantasy」有沒有開。', '省電模式、背景限制（部分 Android 品牌）會延遲推播，可把 CPBL Fantasy 加入「不限制」的名單。', '推播大約一分鐘內送到；站內的 🔔 一定看得到，推播只是額外提醒。']],
  ['我不小心按了「封鎖」', ['iPhone：設定 → 通知 → CPBL Fantasy → 允許通知。', 'Android Chrome：網址列左側的鎖頭／調整圖示 → 權限 → 通知 → 允許。（安裝成 App 的話：長按圖示 → 應用程式資訊 → 通知。）', '電腦 Chrome／Edge：網址列左側的圖示 → 網站設定 → 通知 → 允許。', '改完回到 🔔 → 設定，再按一次「開啟推播」。']],
  ['換手機或重新安裝了', ['每台裝置要各自開啟一次推播（🔔 → 設定 → 開啟推播）。舊裝置的訂閱失效後系統會自動清掉。']],
  ['想暫時不要收', ['🔔 → 設定：可以關掉某幾種通知、靜音某個聯盟，或把「推播總開關」關掉（站內通知仍會保留）。']],
  ['要刪掉捷徑', ['iPhone：長按圖示 → 移除 App。Android：長按圖示 → 解除安裝。電腦：開啟 App 後右上角「⋮」→ 解除安裝。']],
]

const KINDS = [
  ['🔁 交易', '有人向你提案、對方接受或拒絕、審核結果（否決／自動取消）、交易成立。'],
  ['📝 Waiver', '你的 Waiver 申請成功，或失敗（附原因：順位較低、本週新增已達上限、陣容超過上限…）。'],
  ['👥 球員異動', '聯盟裡其他人新增、釋出球員、Waiver 取得球員，以及其他人之間的交易成立。'],
  ['🏟️ 聯盟', '公開加入的申請（管理員收到）與審核結果（申請人收到）。'],
]

export default function NotificationGuidePage() {
  const [tab, setTab] = useState('ios')
  const [env, setEnv] = useState(null)
  useEffect(() => {
    const e = detectEnv(); setEnv(e)
    setTab(e.ios ? 'ios' : e.android ? 'android' : 'desktop')
  }, [])
  const p = PLATFORMS.find((x) => x.id === tab)
  const card = 'rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70'
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
      <Link href="/notifications" className="text-sm font-semibold text-cyan-700 hover:underline dark:text-cyan-300">← 回通知</Link>
      <h1 className="mt-2 text-2xl font-black text-slate-900 dark:text-white">加到主畫面，收到聯盟異動通知</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">把 CPBL Fantasy 加到手機桌面（像 App 一樣的捷徑），有人向你提案交易、你的 Waiver 有結果、聯盟裡有球員異動時，手機會跳出通知，點一下就開到對應頁面。全部免費，不用下載商店的 App。</p>
      {env?.standalone && <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">✅ 你現在就是從主畫面開啟的，可以直接到 <Link href="/notifications" className="font-bold underline">🔔 通知 → 設定</Link> 開啟推播。</p>}

      <section className={`${card} mt-5`}>
        <h2 className="border-b border-slate-200 px-5 py-3 text-base font-black text-slate-900 dark:border-white/10 dark:text-white">步驟</h2>
        <div className="flex gap-1 px-5 pt-4">
          {PLATFORMS.map((x) => (
            <button key={x.id} type="button" onClick={() => setTab(x.id)} className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-bold sm:text-sm ${tab === x.id ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'border-slate-300 text-slate-500 dark:border-white/15 dark:text-slate-400'}`}>{x.label}</button>
          ))}
        </div>
        <p className="px-5 pt-3 text-xs text-slate-500 dark:text-slate-400">{p.note}</p>
        <ol className="space-y-3 px-5 py-4">
          {p.steps.map((s, i) => (
            <li key={i} className="flex gap-3 text-sm text-slate-700 dark:text-slate-200">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-cyan-500/15 text-xs font-black text-cyan-700 dark:text-cyan-300">{i + 1}</span>
              <span className="pt-0.5">{s}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className={`${card} mt-5`}>
        <h2 className="border-b border-slate-200 px-5 py-3 text-base font-black text-slate-900 dark:border-white/10 dark:text-white">會收到哪些通知</h2>
        <ul className="divide-y divide-slate-100 dark:divide-white/10">
          {KINDS.map(([t, d]) => (<li key={t} className="px-5 py-3 text-sm"><b className="text-slate-900 dark:text-white">{t}</b><span className="block text-slate-600 dark:text-slate-300">{d}</span></li>))}
        </ul>
        <p className="px-5 pb-4 pt-1 text-xs text-slate-500 dark:text-slate-400">每一種都能在「🔔 → 設定」單獨關掉，也可以靜音整個聯盟。推播只放標題和一行說明，不含敏感資料。</p>
      </section>

      <section className={`${card} mt-5`}>
        <h2 className="border-b border-slate-200 px-5 py-3 text-base font-black text-slate-900 dark:border-white/10 dark:text-white">常見問題</h2>
        <div className="divide-y divide-slate-100 dark:divide-white/10">
          {FAQ.map(([q, a]) => (
            <details key={q} id={q.includes('封鎖') ? 'denied' : undefined} className="group px-5 py-3 text-sm">
              <summary className="cursor-pointer font-bold text-slate-800 dark:text-slate-100">{q}</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600 dark:text-slate-300">{a.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </details>
          ))}
        </div>
      </section>
    </div>
  )
}
