'use client'
// 圖例：說明系統裡各種標籤、縮寫與數據格式的意思。
import ModalShell, { MODAL_PRIMARY_BTN } from '@/components/ModalShell'
import { LEGEND_TEXT } from '@/lib/shared/legendTerms'
import { statZhName } from '@/lib/shared/statNames'

// "Stat Name (Abbr)" -> { name, abbr }
const parseStat = (statString) => {
    const matches = statString.match(/(.+)\s+\(([^)]+)\)/)
    if (matches) return { name: matches[1].trim(), abbr: matches[2].trim() }
    return { name: statString, abbr: statString }
}

const chip = 'inline-flex items-center justify-center rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap'

function Section({ title, children }) {
    return (
        <section>
            <h4 className="mb-2.5 flex items-center gap-2 text-sm font-black tracking-wide text-slate-900 dark:text-white">
                <span className="h-4 w-1.5 rounded-full bg-cyan-500" />
                {title}
            </h4>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50 dark:divide-white/5 dark:border-white/10 dark:bg-white/5">
                {children}
            </div>
        </section>
    )
}

function Row({ badge, children }) {
    return (
        <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
            <span className="shrink-0">{badge}</span>
            <span className="text-right text-sm text-slate-600 dark:text-slate-300">{children}</span>
        </div>
    )
}

function StatList({ stats, pitcher = false }) {
    return (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50 dark:divide-white/5 dark:border-white/10 dark:bg-white/5">
            {stats.map((stat) => {
                const { name, abbr } = parseStat(stat)
                // 投手的 H、HR、K、BB、HBP 是「被／奪／保送」的意思，和打者的同縮寫不同
                const zh = statZhName(abbr, pitcher)
                return (
                    <div key={stat} className="flex items-center justify-between gap-3 px-3.5 py-2 text-sm">
                        <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300">{abbr}</span>
                        <span className="text-right text-slate-600 dark:text-slate-300">{zh ? <>{zh} <span className="text-xs text-slate-400">{name}</span></> : name}</span>
                    </div>
                )
            })}
        </div>
    )
}

const TEAMS = [
    { abbr: 'UL', zh: '統一獅', en: 'Uni-Lions', color: 'text-orange-500 dark:text-orange-400' },
    { abbr: 'FG', zh: '富邦悍將', en: 'Guardians', color: 'text-blue-500 dark:text-blue-400' },
    { abbr: 'RM', zh: '樂天桃猿', en: 'Monkeys', color: 'text-rose-500 dark:text-rose-400' },
    { abbr: 'B', zh: '中信兄弟', en: 'Brothers', color: 'text-yellow-600 dark:text-yellow-400' },
    { abbr: 'W', zh: '味全龍', en: 'Dragons', color: 'text-red-500 dark:text-red-400' },
    { abbr: 'TSG', zh: '台鋼雄鷹', en: 'Hawks', color: 'text-green-600 dark:text-green-400' },
]

export default function LegendModal({ isOpen, onClose, batterStats = [], pitcherStats = [] }) {
    return (
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            title="圖例與名詞說明"
            subtitle="標籤、縮寫與數據格式的意思"
            maxWidth="max-w-4xl"
            zIndex="z-[100000]"
            footer={<div className="flex justify-end"><button onClick={onClose} className={MODAL_PRIMARY_BTN}>關閉</button></div>}
        >
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                <div className="space-y-6">
                    <Section title="球員狀態">
                        <Row badge={<span className={`${chip} bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300`}>FA</span>}>
                            {LEGEND_TEXT.fa}
                        </Row>
                        <Row badge={<span className={`${chip} bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300`}>Waiver 10/25</span>}>
                            {LEGEND_TEXT.waiver}
                        </Row>
                        <Row badge={<span className={`${chip} bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300`}>玩家暱稱</span>}>
                            {LEGEND_TEXT.owned}
                        </Row>
                        <Row badge={<span className={`${chip} bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300`}>我的球員</span>}>
                            {LEGEND_TEXT.mine}
                        </Row>
                    </Section>

                    <Section title="特殊標籤">
                        <Row badge={<span className="flex h-6 w-6 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/20 text-xs font-bold text-cyan-600 dark:text-cyan-300">F</span>}>
                            {LEGEND_TEXT.foreigner}
                        </Row>
                        <Row badge={<span className={`${chip} border border-yellow-500/30 bg-yellow-500/20 text-yellow-700 dark:text-yellow-300`}>NA</span>}>
                            {LEGEND_TEXT.nonMajor}
                        </Row>
                        <Row badge={<span className={`${chip} border border-red-500/30 bg-red-500/20 text-red-700 dark:text-red-300`}>DR</span>}>
                            {LEGEND_TEXT.deregistered}
                        </Row>
                        <Row badge={<span className={`${chip} border border-red-500/30 bg-red-500/20 text-red-700 dark:text-red-300`}>NR</span>}>
                            {LEGEND_TEXT.unregistered}
                        </Row>
                    </Section>

                    <Section title="今日先發標示">
                        <Row badge={<span className={`${chip} bg-green-600 text-white`}>3</span>}>
                            {LEGEND_TEXT.lineupNumber}
                        </Row>
                        <Row badge={<span className={`${chip} bg-red-600 text-white`}>X</span>}>
                            {LEGEND_TEXT.lineupAbsent}
                        </Row>
                        <Row badge={<span className={`${chip} bg-green-600 text-white`}>V</span>}>
                            {LEGEND_TEXT.startingPitcher}
                        </Row>
                    </Section>

                    <Section title="陣容格位">
                        <Row badge={<span className={`${chip} border border-cyan-500/30 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300`}>C、1B、SS…</span>}>
                            {LEGEND_TEXT.slotActive}
                        </Row>
                        <Row badge={<span className={`${chip} border border-slate-300 bg-slate-200 text-slate-700 dark:border-slate-600 dark:bg-slate-700/60 dark:text-slate-300`}>BN</span>}>
                            {LEGEND_TEXT.slotBench}
                        </Row>
                        <Row badge={<span className={`${chip} border border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300`}>NA</span>}>
                            {LEGEND_TEXT.slotNa}
                        </Row>
                        <Row badge={<span className={`${chip} border border-dashed border-slate-400 text-slate-500`}>Empty</span>}>
                            {LEGEND_TEXT.slotEmpty}
                        </Row>
                    </Section>

                    <Section title="比賽資訊">
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">18:35 vs UL</span>}>
                            {LEGEND_TEXT.gameTime}
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold"><span className="text-green-600 dark:text-green-400">6:3 W</span> @ FG</span>}>
                            {LEGEND_TEXT.gameFinal}
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-red-500">PPD</span>}>
                            {LEGEND_TEXT.gamePostponed}
                        </Row>
                    </Section>
                </div>

                <div className="space-y-6">
                    <Section title="球隊縮寫">
                        <div className="grid grid-cols-2 gap-px bg-slate-100 dark:bg-white/5 sm:grid-cols-3">
                            {TEAMS.map((team) => (
                                <div key={team.abbr} className="flex flex-col items-center bg-slate-50 px-2 py-3 dark:bg-slate-900">
                                    <span className={`text-lg font-black ${team.color}`}>{team.abbr}</span>
                                    <span className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{team.zh}</span>
                                    <span className="text-[10px] text-slate-400">{team.en}</span>
                                </div>
                            ))}
                        </div>
                    </Section>

                    <Section title="數據顯示格式">
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">AVG OBP SLG OPS</span>}>
                            3 位小數、省略開頭的 0，例如 .333（OPS 超過 1 時顯示 1.012）
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">OBPA WIN%</span>}>
                            同上，3 位小數，例如 .366、.667
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">ERA WHIP</span>}>
                            2 位小數，例如 3.45、1.23
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">K/9 BB/9 H/9 K/BB</span>}>
                            2 位小數，例如 9.00
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">IP</span>}>
                            局數.出局數：9.1 是 9 又 1/3 局、9.2 是 9 又 2/3 局
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-300">FP</span>}>
                            積分制的積分，2 位小數
                        </Row>
                    </Section>

                    {batterStats.length > 0 && (
                        <section>
                            <h4 className="mb-2.5 flex items-center gap-2 text-sm font-black tracking-wide text-slate-900 dark:text-white">
                                <span className="h-4 w-1.5 rounded-full bg-sky-500" />
                                本聯盟的打者數據
                            </h4>
                            <StatList stats={batterStats} />
                        </section>
                    )}

                    {pitcherStats.length > 0 && (
                        <section>
                            <h4 className="mb-2.5 flex items-center gap-2 text-sm font-black tracking-wide text-slate-900 dark:text-white">
                                <span className="h-4 w-1.5 rounded-full bg-amber-500" />
                                本聯盟的投手數據
                            </h4>
                            <StatList stats={pitcherStats} pitcher />
                        </section>
                    )}
                </div>
            </div>
        </ModalShell>
    )
}
