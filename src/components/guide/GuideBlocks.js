// 使用教學的內容排版：把 guideContent.js 的「區塊」畫成頁面。
// 純伺服器元件（沒有 hooks），內容與規則都來自共用資料，這裡只負責外觀。
import Link from 'next/link'
import { SCORING_TYPES, SCORING_TYPE_INFO } from '@/lib/shared/scoringTypes'
import { defaultSettings, SETTING_OPTIONS } from '@/lib/shared/leagueSettingsSchema'
import { SECTION_META, fieldLabel, fieldHint, optionLabel } from '@/components/leagueForm/labels'

const card = 'rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70'

const NOTE_TONES = {
  tip: { box: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100', label: '小提醒' },
  info: { box: 'border-cyan-300 bg-cyan-50 text-cyan-900 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-100', label: '補充' },
  warn: { box: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100', label: '注意' },
}

function Note({ tone = 'info', text }) {
  const t = NOTE_TONES[tone] || NOTE_TONES.info
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${t.box}`}>
      <span className="mr-2 font-black">{t.label}</span>
      {text}
    </div>
  )
}

function Steps({ items }) {
  return (
    <ol className="space-y-2.5">
      {items.map((text, i) => (
        <li key={i} className="flex gap-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-cyan-500 text-xs font-black text-slate-950">{i + 1}</span>
          <span className="min-w-0 flex-1">{text}</span>
        </li>
      ))}
    </ol>
  )
}

function Bullets({ items }) {
  return (
    <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-700 marker:text-cyan-500 dark:text-slate-200">
      {items.map((text, i) => <li key={i}>{text}</li>)}
    </ul>
  )
}

function Table({ head, rows }) {
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full min-w-[20rem] text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
            {head.map((h) => <th key={h} className="px-3 py-2.5">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-white/5">
          {rows.map((row, i) => (
            <tr key={i} className="align-top text-slate-700 dark:text-slate-200">
              {row.map((cell, j) => <td key={j} className={`px-3 py-2.5 leading-relaxed ${j === 0 ? 'font-bold text-slate-900 dark:text-white' : ''}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Glossary({ items }) {
  return (
    <dl className={`${card} divide-y divide-slate-100 dark:divide-white/5`}>
      {items.map((it) => (
        <div key={it.term} className="px-4 py-3">
          <dt className="text-sm font-black text-slate-900 dark:text-white">{it.term}</dt>
          <dd className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{it.def}</dd>
        </div>
      ))}
    </dl>
  )
}

function ScoringTypes() {
  return (
    <div className="space-y-3">
      {SCORING_TYPES.map((key) => {
        const info = SCORING_TYPE_INFO[key]
        return (
          <section key={key} className={`${card} p-4`}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-black text-slate-900 dark:text-white">{info.short}</h3>
              <span className="text-xs text-slate-400">{key}</span>
            </div>
            <p className="mt-1 text-sm font-semibold text-cyan-700 dark:text-cyan-300">{info.tagline}</p>
            <dl className="mt-3 space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              <div><dt className="inline font-bold text-slate-900 dark:text-white">比分：</dt><dd className="inline">{info.howScore}</dd></div>
              <div><dt className="inline font-bold text-slate-900 dark:text-white">勝負：</dt><dd className="inline">{info.howWin}</dd></div>
              <div><dt className="inline font-bold text-slate-900 dark:text-white">戰績：</dt><dd className="inline">{info.howRecord}</dd></div>
              <div className="rounded-lg bg-slate-100 px-3 py-2 text-[13px] dark:bg-white/5"><span className="font-bold">舉例　</span>{info.example}</div>
            </dl>
          </section>
        )
      })}
    </div>
  )
}

// ── 聯盟設定欄位表：欄位名稱、說明、預設值、選項都取自建立／編輯聯盟表單用的同一份資料 ──
const FREE_TEXT = {
  'League Name': '自由填寫',
  'Live Draft Time': '自行選擇日期與時間',
  'Start Scoring On': '從賽季表算出的日期中選',
  'Playoffs start': '從賽季表算出的日期中選',
}

function shortList(key, options) {
  const labels = options.map((o) => optionLabel(key, o))
  return labels.length > 8 ? `${labels[0]} ～ ${labels[labels.length - 1]}（共 ${labels.length} 項）` : labels.join('、')
}

function describeDefault(key, value) {
  if (key === 'Roster Positions') {
    const counts = Object.entries(value || {}).map(([pos, n]) => `${pos}×${n}`)
    return counts.join('、')
  }
  if (Array.isArray(value)) return null
  if (value === '' || value === undefined || value === null) return null
  return optionLabel(key, value)
}

function SettingRow({ fieldKey, defaults }) {
  const hint = fieldHint(fieldKey)
  const options = SETTING_OPTIONS[fieldKey]
  const defText = describeDefault(fieldKey, defaults[fieldKey])
  let choices = null
  if (fieldKey === 'Roster Positions') choices = '每個守位自行設定格數（板凳 BN 沒有上限，NA 格另有上限）'
  else if (fieldKey === 'Batter Stat Categories' || fieldKey === 'Pitcher Stat Categories') choices = `從 ${options.length} 個數據項目中複選，至少選一項`
  else if (FREE_TEXT[fieldKey]) choices = FREE_TEXT[fieldKey]
  else if (options && options.length) choices = shortList(fieldKey, options)
  return (
    <div className="px-4 py-3">
      <div className="text-sm font-black text-slate-900 dark:text-white">{fieldLabel(fieldKey)}</div>
      {hint && <p className="mt-0.5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{hint}</p>}
      <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        {defText && <span className="mr-3"><span className="font-bold">預設</span>　{defText}</span>}
        {choices && <span><span className="font-bold">可選</span>　{choices}</span>}
      </p>
    </div>
  )
}

function Settings({ sections }) {
  const defaults = defaultSettings()
  return (
    <div className="space-y-4">
      {sections.map((sectionKey) => {
        const meta = SECTION_META[sectionKey]
        const fields = Object.keys(defaults[sectionKey] || {})
        return (
          <section key={sectionKey} className={card}>
            <header className="border-b border-slate-200 px-4 py-3 dark:border-white/10">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">{meta.title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">{meta.desc}</p>
            </header>
            <div className="divide-y divide-slate-100 dark:divide-white/5">
              {fields.map((f) => <SettingRow key={f} fieldKey={f} defaults={defaults[sectionKey]} />)}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function Links({ items }) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((l) => (
        <Link key={l.href} href={l.href} className="inline-flex items-center rounded-xl border border-cyan-300 bg-cyan-50 px-3.5 py-2 text-sm font-bold text-cyan-800 hover:bg-cyan-100 dark:border-cyan-500/30 dark:bg-cyan-500/10 dark:text-cyan-200 dark:hover:bg-cyan-500/20">
          {l.label} →
        </Link>
      ))}
    </div>
  )
}

export function GuideBlock({ block }) {
  switch (block.t) {
    case 'p': return <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">{block.text}</p>
    case 'steps': return <Steps items={block.items} />
    case 'list': return <Bullets items={block.items} />
    case 'note': return <Note tone={block.tone} text={block.text} />
    case 'table': return <Table head={block.head} rows={block.rows} />
    case 'glossary': return <Glossary items={block.items} />
    case 'scoringTypes': return <ScoringTypes />
    case 'settings': return <Settings sections={block.sections} />
    case 'links': return <Links items={block.items} />
    default: return null
  }
}

export default function GuideSections({ sections }) {
  return (
    <div className="space-y-10">
      {sections.map((section) => (
        <section key={section.id} id={section.id} className="scroll-mt-20 space-y-4">
          <h2 className="flex items-center gap-2 text-xl font-black text-slate-900 dark:text-white">
            <span className="h-5 w-1.5 shrink-0 rounded-full bg-cyan-500" />
            {section.heading}
          </h2>
          {section.blocks.map((block, i) => <GuideBlock key={i} block={block} />)}
        </section>
      ))}
    </div>
  )
}
