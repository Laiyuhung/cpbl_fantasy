// 選秀順位方式（#503）：蛇形、線性、每輪隨機。整份選秀順序（每個 pick_number 輪到誰）一律在這裡算，資料庫不算洗牌。
//   · snake（蛇形，預設，現行）：奇數輪 1→N，偶數輪 N→1。
//   · linear（線性）：每輪都是 1→N。
//   · random（每輪隨機）：每一輪都重新隨機排（每輪每位玩家各出現一次）；第 1 輪就是 managerOrder 本身，之後的輪次各自洗牌。
// 純函式、沒有相依：測試可注入 rng（回傳 [0, 1) 的函式）讓結果可重現。

export const DRAFT_ORDER_TYPES = ['snake', 'linear', 'random']
export const DEFAULT_DRAFT_ORDER_TYPE = 'snake'

export const DRAFT_ORDER_LABELS = {
  snake: '蛇形',
  linear: '線性',
  random: '每輪隨機',
}

export const DRAFT_ORDER_DESCRIPTIONS = {
  snake: '蛇形（S 型）：第 1 輪由第 1 順位排到最後，第 2 輪反過來，第 3 輪再從第 1 順位開始，依此類推。',
  linear: '線性：每一輪都照同一個順序，從第 1 順位排到最後。',
  random: '每輪隨機：第 1 輪照下面的順序，之後每一輪都重新隨機排列（每輪每位玩家各選 1 位）。',
}

export const isDraftOrderType = (v) => DRAFT_ORDER_TYPES.includes(v)

/** 資料庫值（可能是 null、舊資料或亂值）→ 一定是三種之一；認不得的當蛇形（既有聯盟都是蛇形） */
export const normalizeDraftOrderType = (v) => (isDraftOrderType(v) ? v : DEFAULT_DRAFT_ORDER_TYPE)

export const draftOrderLabel = (v) => DRAFT_ORDER_LABELS[normalizeDraftOrderType(v)]

/** Fisher-Yates 洗牌（回傳新陣列，不改原陣列）。rng 是回傳 [0, 1) 的函式，預設 Math.random。 */
export function shuffle(list, rng = Math.random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

function assertInputs(managerOrder, rounds) {
  if (!Array.isArray(managerOrder) || managerOrder.length === 0) throw new RangeError('至少要有一位玩家')
  if (new Set(managerOrder).size !== managerOrder.length) throw new RangeError('玩家不能重複')
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 100) throw new RangeError('輪數必須是 1 到 100 的整數')
}

/**
 * 依方式算出整份選秀順序：回傳長度 teams × rounds 的玩家編號陣列，index 0 是 pick_number 1。
 *   type          'snake' | 'linear' | 'random'（認不得的丟 RangeError，不要默默用蛇形）
 *   managerOrder  第 1 輪的順序（呼叫端已決定：隨機洗牌的結果，或管理員手動調整後的順序）
 *   rounds        輪數
 *   rng           只有 random 用：第 2 輪起每輪各洗一次牌
 */
export function buildDraftSequence({ type = DEFAULT_DRAFT_ORDER_TYPE, managerOrder, rounds, rng = Math.random } = {}) {
  if (!isDraftOrderType(type)) throw new RangeError(`不認得的選秀順位方式：${type}`)
  assertInputs(managerOrder, rounds)
  const out = []
  for (let r = 1; r <= rounds; r++) {
    let round
    if (type === 'snake') round = r % 2 === 0 ? [...managerOrder].reverse() : managerOrder
    else if (type === 'linear') round = managerOrder
    else round = r === 1 ? managerOrder : shuffle(managerOrder, rng)
    for (const m of round) out.push(m)
  }
  return out
}

/** 序列 → 每一輪的順序（陣列的陣列） */
export function sequenceToRounds(sequence, teams) {
  if (!Array.isArray(sequence) || !Number.isInteger(teams) || teams < 1 || sequence.length % teams !== 0) throw new RangeError('序列長度必須是隊數的整數倍')
  const rounds = []
  for (let i = 0; i < sequence.length; i += teams) rounds.push(sequence.slice(i, i + teams))
  return rounds
}

/** 檢查整份序列：長度 = 隊數 × 輪數、每輪每位成員剛好一次。回傳錯誤訊息，沒問題回 ''（資料庫 draft_init／draft_reorder 做同一套檢查）。 */
export function validateDraftSequence({ sequence, members, rounds }) {
  if (!Array.isArray(sequence) || !Array.isArray(members) || members.length === 0) return '選秀順序不正確'
  const teams = members.length
  if (new Set(members).size !== teams) return '玩家不能重複'
  if (sequence.length !== teams * rounds) return '選秀順序長度不正確'
  const want = [...members].sort().join(',')
  for (let i = 0; i < sequence.length; i += teams) {
    if ([...sequence.slice(i, i + teams)].sort().join(',') !== want) return `第 ${i / teams + 1} 輪不是每位玩家剛好一次`
  }
  return ''
}

/**
 * 手動調整第 1 輪順序後的整份新序列：
 *   · snake／linear：其他輪照規則連動重算（等於 buildDraftSequence）；
 *   · random：第 1 輪換成新順序，第 2 輪起「保持原樣」（調一個人不要讓其他輪全變）。
 *   currentSequence 是目前資料庫裡的序列（依 pick_number）；newFirstRound 必須與目前第 1 輪是同一批玩家。
 */
export function reorderDraftSequence({ type, currentSequence, newFirstRound, teams }) {
  if (!isDraftOrderType(type)) throw new RangeError(`不認得的選秀順位方式：${type}`)
  if (!Array.isArray(newFirstRound) || newFirstRound.length !== teams) throw new RangeError('順序長度必須等於隊數')
  const rounds = sequenceToRounds(currentSequence, teams)
  if ([...rounds[0]].sort().join(',') !== [...newFirstRound].sort().join(',')) throw new RangeError('成員必須與目前的選秀順序完全相同')
  if (type === 'random') return [...newFirstRound, ...currentSequence.slice(teams)]
  return buildDraftSequence({ type, managerOrder: newFirstRound, rounds: rounds.length })
}

/** 把清單裡第 index 個往前（delta = -1）或往後（delta = 1）移一格；超出範圍回傳原樣（新陣列，不改原陣列）。給「調整順位」的上移／下移按鈕用。 */
export function moveItem(list, index, delta) {
  const to = index + delta
  if (!Array.isArray(list) || index < 0 || index >= list.length || to < 0 || to >= list.length) return Array.isArray(list) ? [...list] : []
  const out = [...list]
  const [item] = out.splice(index, 1)
  out.splice(to, 0, item)
  return out
}

/** 兩個順序是不是完全一樣（長度與每個位置都相同） */
export const sameOrder = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])

/** 畫面上「這個方式的選秀」標籤：蛇形選秀／線性選秀／每輪隨機選秀 */
export const draftOrderBadge = (v) => `${draftOrderLabel(v)}選秀`
