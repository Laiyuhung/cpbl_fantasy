'use client'
// 圖例：說明系統裡各種標籤、縮寫與數據格式的意思。
import ModalShell, { MODAL_PRIMARY_BTN } from '@/components/ModalShell'
import { NA_SLOT_DESCRIPTION } from '@/lib/rosterSlots'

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

// 數據縮寫的中文名稱（縮寫本身維持英文）
const STAT_ZH = {
    GP: '出賽場數', PA: '打席', AB: '打數', H: '安打', '1B': '一壘安打', '2B': '二壘安打', '3B': '三壘安打', HR: '全壘打',
    XBH: '長打', TB: '壘打數', R: '得分', RBI: '打點', K: '三振', BB: '四壞球', HBP: '觸身球', SH: '犧牲短打', SF: '犧牲飛球',
    SB: '盜壘', CS: '盜壘失敗', GIDP: '雙殺打', CYC: '完全打擊', AVG: '打擊率', OBP: '上壘率', SLG: '長打率', OPS: '攻擊指數',
    APP: '登板場數', GS: '先發場數', RAPP: '救援登板場數', IP: '投球局數', OUT: '出局數', TBF: '面對打者數', PC: '投球數',
    W: '勝投', L: '敗投', HLD: '中繼成功', SV: '救援成功', 'SV+HLD': '救援＋中繼', RW: '救援勝投', RL: '救援敗投',
    RA: '失分', ER: '責任失分', IBB: '故意四壞', QS: '優質先發', CG: '完投', SHO: '完封', PG: '完全比賽', NH: '無安打比賽',
    ERA: '防禦率', WHIP: '每局被上壘率', 'WIN%': '勝率', 'K/9': '每九局三振', 'BB/9': '每九局保送', 'K/BB': '三振保送比',
    'H/9': '每九局被安打', OBPA: '被上壘率',
};

function StatList({ stats, pitcher = false }) {
    return (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50 dark:divide-white/5 dark:border-white/10 dark:bg-white/5">
            {stats.map((stat) => {
                const { name, abbr } = parseStat(stat)
                // 投手的 H、HR、K、BB、HBP 是「被／奪／保送」的意思，和打者的同縮寫不同
                const zh = pitcher && ({ H: '被安打', HR: '被全壘打', K: '奪三振', BB: '保送', HBP: '觸身球' }[abbr]) || STAT_ZH[abbr]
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
                            自由球員，可以直接 Add
                        </Row>
                        <Row badge={<span className={`${chip} bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300`}>Waiver 10/25</span>}>
                            Waiver 中，可以申請到該日期為止
                        </Row>
                        <Row badge={<span className={`${chip} bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300`}>玩家暱稱</span>}>
                            已經在某位玩家的名單上
                        </Row>
                        <Row badge={<span className={`${chip} bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300`}>我的球員</span>}>
                            在你自己的名單上
                        </Row>
                    </Section>

                    <Section title="特殊標籤">
                        <Row badge={<span className="flex h-6 w-6 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/20 text-xs font-bold text-cyan-600 dark:text-cyan-300">F</span>}>
                            外籍球員（Foreigner）
                        </Row>
                        <Row badge={<span className={`${chip} border border-yellow-500/30 bg-yellow-500/20 text-yellow-700 dark:text-yellow-300`}>NA</span>}>
                            非一軍（二軍）
                        </Row>
                        <Row badge={<span className={`${chip} border border-red-500/30 bg-red-500/20 text-red-700 dark:text-red-300`}>DR</span>}>
                            註銷（Deregistered）
                        </Row>
                        <Row badge={<span className={`${chip} border border-red-500/30 bg-red-500/20 text-red-700 dark:text-red-300`}>NR</span>}>
                            未註冊（Unregistered）
                        </Row>
                    </Section>

                    <Section title="今日先發標示">
                        <Row badge={<span className={`${chip} bg-green-600 text-white`}>3</span>}>
                            在今日先發名單中，數字是打序
                        </Row>
                        <Row badge={<span className={`${chip} bg-red-600 text-white`}>X</span>}>
                            球隊已公布先發，但他不在名單裡
                        </Row>
                        <Row badge={<span className={`${chip} bg-green-600 text-white`}>V</span>}>
                            今日先發投手
                        </Row>
                    </Section>

                    <Section title="陣容格位">
                        <Row badge={<span className={`${chip} border border-cyan-500/30 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300`}>C、1B、SS…</span>}>
                            先發守位，計入當天成績
                        </Row>
                        <Row badge={<span className={`${chip} border border-slate-300 bg-slate-200 text-slate-700 dark:border-slate-600 dark:bg-slate-700/60 dark:text-slate-300`}>BN</span>}>
                            板凳，不計入當天成績
                        </Row>
                        <Row badge={<span className={`${chip} border border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300`}>NA</span>}>
                            {NA_SLOT_DESCRIPTION}
                        </Row>
                        <Row badge={<span className={`${chip} border border-dashed border-slate-400 text-slate-500`}>Empty</span>}>
                            這個先發格目前沒有放人
                        </Row>
                    </Section>

                    <Section title="比賽資訊">
                        <Row badge={<span className="font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">18:35 vs UL</span>}>
                            預定開賽時間；vs 是主場、@ 是客場
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold"><span className="text-green-600 dark:text-green-400">6:3 W</span> @ FG</span>}>
                            已結束：比分與勝負（W 勝、L 敗、T 和）
                        </Row>
                        <Row badge={<span className="font-mono text-xs font-bold text-red-500">PPD</span>}>
                            延賽（Postponed）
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
