'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { detectEnv } from '@/lib/client/pushClient'

// 教學：把網站加到主畫面（捷徑）並開啟推播通知。不需要登入就能看。
const PLATFORMS = [
  {
    id: 'ios', label: 'iPhone／iPad', note: '建議用 Safari 操作（最穩），而且需要 iOS 16.4 以上。iPhone 一定要先加到主畫面才收得到推播；加好之後手機鎖屏、休眠、App 沒打開也收得到。',
    steps: [
      '用 Safari 開啟 cpblfantasy.vercel.app 並登入。任何一個 Safari 分頁都可以（一般分頁、分頁群組裡的分頁都行）。',
      '點螢幕下方中間的「分享」按鈕（方框加向上箭頭）。',
      '往下滑，點「加入主畫面」。',
      '名稱保持 CPBL Fantasy，點右上角「加入」。',
      '回到手機桌面，點剛剛出現的 ⚾ 圖示開啟（以後都從這個圖示進來；從 Safari 進來不能開推播）。這個圖示是獨立的 App 視窗，登入狀態和 Safari 分開，第一次開啟要再登入一次；之後不管你是在哪個頁面加入的，都會從網站首頁（/home）開始。',
      '在 App 裡點左側／上方的 🔔 → 上方「設定」→「開啟推播」，跳出視窗時選「允許」。',
      '按「送一則測試通知」，幾秒內手機會跳出通知就成功了。',
    ],
    warnings: [
      '「無痕分頁」不能加入主畫面，也收不到推播，請切到一般分頁。',
      '從 LINE、Facebook、Instagram 等 App 內建瀏覽器打開的連結不行，請先點「在 Safari 中開啟」。',
    ],
  },
  {
    id: 'android', label: 'Android', note: 'Chrome、Samsung Internet、Edge 都可以；不一定要加到主畫面也能收通知，但加了比較像 App。加好、開啟推播之後，手機鎖屏、休眠、App 沒打開也收得到（少數品牌的省電功能會延遲，見下方常見問題）。',
    steps: [
      '用 Chrome 開啟 cpblfantasy.vercel.app 並登入。任何一個分頁都可以。',
      '點右上角「⋮」選單。',
      '點「安裝應用程式」或「加到主畫面」（不同版本字樣不同），再點「安裝」。',
      '桌面（或應用程式列表）會出現 ⚾ CPBL Fantasy 圖示，點它開啟。（登入狀態通常會沿用 Chrome 的；如果被要求再登入，登入一次即可。不管在哪個頁面安裝，都會從網站首頁 /home 開始。）',
      '點 🔔 → 上方「設定」→「開啟推播」，跳出權限視窗時選「允許」。',
      '按「送一則測試通知」確認收得到。',
    ],
    warnings: [
      '「無痕分頁」不能安裝，也收不到推播，請切到一般分頁。',
      '從 LINE、Facebook 等 App 內建瀏覽器打開的連結不行，請先改用 Chrome 開啟。',
    ],
  },
  {
    id: 'desktop', label: '電腦（Chrome／Edge）', note: 'Windows、Mac、Linux 都適用，支援 Chrome、Edge、Firefox（Mac 另可用 Safari）。不加捷徑也能收通知，但瀏覽器要開著（可以縮小在背景）；整個關掉就收不到。安裝成應用程式後有自己的視窗，比較不會被誤關。',
    steps: [
      '用 Chrome、Edge 或 Firefox 開啟 cpblfantasy.vercel.app 並登入。',
      '（選用）網址列右側會出現「安裝」圖示（螢幕加向下箭頭），點它再按「安裝」，桌面就會有捷徑，之後直接開啟。',
      '點導覽列的 🔔 → 上方「設定」→「開啟推播」，網址列旁跳出視窗時選「允許」。',
      '按「送一則測試通知」，Windows 在右下角、Mac 在右上角會跳出通知；Linux 依桌面環境（GNOME、KDE 等）顯示在畫面上方或右上角，要確認系統的「勿擾」沒開。',
      'Mac 的 Safari 也支援：選單「檔案 → 加入 Dock」，再照上面步驟開啟推播。Firefox 的桌面版不能「安裝」成應用程式，但開著瀏覽器同樣能收推播。',
    ],
    warnings: [
      '無痕／私密視窗不能收推播，請用一般視窗。',
      'Windows 若沒有跳出通知：到「設定 → 系統 → 通知」確認瀏覽器的通知有開，並關掉「專注輔助」。',
      'Mac 若沒有跳出通知：到「系統設定 → 通知」找到你的瀏覽器，打開「允許通知」並關掉「專注模式」。',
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
  ['👥 球員異動', '聯盟裡其他人 Add、Drop 球員、Waiver 取得球員，以及其他人之間的交易成立。'],
  ['🎯 選秀', '輪到你選秀（含每手時間）、再 3 手就輪到你的預告。'],
  ['🏟️ 聯盟', '加入申請（管理員收到）與審核結果（申請人收到）。'],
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
        {p.warnings?.length > 0 && (
          <div data-testid="guide-warnings" className="mx-5 mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <p className="font-black">⚠️ 注意</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">{p.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          </div>
        )}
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
