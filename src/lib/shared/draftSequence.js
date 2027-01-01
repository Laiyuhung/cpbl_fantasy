// 選秀順位方式（#503、#511）：S型、順序、盟主決定。整份選秀順序（每個 pick_number 輪到誰）一律在這裡算，資料庫不算洗牌。
//   · snake（S型，預設，現行）：奇數輪 1→N，偶數輪 N→1。
//   · linear（順序）：每輪都是 1→N。
//   · commissioner（盟主決定）：每一輪的順序都由盟主（與共同管理員）自己排（可一鍵帶入S型或順序）；盟主沒有排序時，系統預設用S型。
//     「盟主已排」記在 league_settings.draft_order_decided_at（盟主明確儲存過順序的時間；null＝還沒排）。
// 使用者看得到的名稱與說明都集中在這個檔案（全站用字：S型、順序、盟主決定）。
// 純函式、沒有相依：測試可注入 rng（回傳 [0, 1) 的函式）讓結果可重現。

export const DRAFT_ORDER_TYPES = ['snake', 'linear', 'commissioner']
export const DEFAULT_DRAFT_ORDER_TYPE = 'snake'

export const DRAFT_ORDER_LABELS = {
  snake: 'S型',
  linear: '順序',
  commissioner: '盟主決定',
}

// 「S型選秀」「順序選秀」「盟主決定」：畫面上標籤用（盟主決定本身就是完整說法，不再加「選秀」）
export const DRAFT_ORDER_BADGES = {
  snake: 'S型選秀',
  linear: '順序選秀',
  commissioner: '盟主決定',
}

// 盟主決定的規則說明（沒有標籤前綴，接在「盟主決定」之後使用）
export const COMMISSIONER_RULE_TEXT = '每一輪的順序都由盟主決定（也可以一鍵帶入S型或順序）；盟主沒有排序時，系統預設用S型。'

export const DRAFT_ORDER_DESCRIPTIONS = {
  snake: 'S型：第 1 輪由第 1 順位排到最後，第 2 輪反過來，第 3 輪再從第 1 順位開始，依此類推。',
  linear: '順序：每一輪都照同一個順序，從第 1 順位排到最後。',
  commissioner: `盟主決定：${COMMISSIONER_RULE_TEXT}`,
}

// 選秀前 12 小時系統自動產生選秀順序（auto_generate_draft_picks）的說明，設定頁在「還沒產生順序」時顯示（#511）。
// 自動產生與手動按「產生選秀順序」同一套規則：照聯盟的順位方式，第 1 輪的基準順序隨機（不再依加入先後）；
// 盟主決定而盟主還沒排時預設用S型。12 對照 GUIDE_FACTS.draftAutoGenerateHours 與資料庫函式的視窗。
export const DRAFT_AUTO_GENERATE_NOTES = {
  snake: '選秀開始前 12 小時若還沒產生順序，系統會自動依S型產生，第 1 輪的順序是隨機的。',
  linear: '選秀開始前 12 小時若還沒產生順序，系統會自動依順序產生，第 1 輪的順序是隨機的，之後每一輪都照同一個順序。',
  commissioner: '選秀開始前 12 小時若還沒產生順序，系統會自動產生：第 1 輪的順序是隨機的，盟主還沒排序時預設用S型。自動產生之後，盟主仍可以在選秀開始前調整每一輪的順序。',
}

// 盟主決定的狀態（draft_order_decided_at 非 null＝盟主已排定）
export const COMMISSIONER_DECIDED_TEXT = '盟主已排定'
export const COMMISSIONER_UNDECIDED_TEXT = '尚未排序，將使用預設S型'

export const isDraftOrderType = (v) => DRAFT_ORDER_TYPES.includes(v)

/** 資料庫值（可能是 null、舊資料或亂值）→ 一定是三種之一；認不得的當S型（既有聯盟都是S型） */
export const normalizeDraftOrderType = (v) => (isDraftOrderType(v) ? v : DEFAULT_DRAFT_ORDER_TYPE)

export const draftOrderLabel = (v) => DRAFT_ORDER_LABELS[normalizeDraftOrderType(v)]

/** 盟主是不是已經排過順序（draft_order_decided_at 有值）。欄位還不存在、null、空字串都是還沒排。 */
export const isOrderDecided = (decidedAt) => decidedAt !== null && decidedAt !== undefined && decidedAt !== ''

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
 *   type          'snake' | 'linear' | 'commissioner'（認不得的丟 RangeError，不要默默用S型）
 *   managerOrder  第 1 輪的順序（呼叫端已決定：隨機洗牌的結果，或盟主手動排好的順序）
 *   rounds        輪數
 * snake 與 commissioner 的第 2 輪起都依S型（盟主只決定第 1 輪）；linear 每輪同一順序。
 */
export function buildDraftSequence({ type = DEFAULT_DRAFT_ORDER_TYPE, managerOrder, rounds } = {}) {
  if (!isDraftOrderType(type)) throw new RangeError(`不認得的選秀順位方式：${type}`)
  assertInputs(managerOrder, rounds)
  const out = []
  for (let r = 1; r <= rounds; r++) {
    const round = type === 'linear' || r % 2 === 1 ? managerOrder : [...managerOrder].reverse()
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

/** 檢查整份序列：長度 = 隊數 × 輪數、每輪每位成員剛好一次。回傳錯誤訊息，沒問題回 ''（資料庫 draft_init 做同一套檢查）。 */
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
 * 手動調整第 1 輪順序後的整份新序列：其他輪照規則連動重算（等於 buildDraftSequence：S型與盟主決定依S型、順序同一順序）。
 *   currentSequence 是目前資料庫裡的序列（依 pick_number），用來取得隊數與輪數；newFirstRound 必須與目前第 1 輪是同一批玩家。
 */
export function reorderDraftSequence({ type, currentSequence, newFirstRound, teams }) {
  if (!isDraftOrderType(type)) throw new RangeError(`不認得的選秀順位方式：${type}`)
  if (!Array.isArray(newFirstRound) || newFirstRound.length !== teams) throw new RangeError('順序長度必須等於隊數')
  const rounds = sequenceToRounds(currentSequence, teams)
  if ([...rounds[0]].sort().join(',') !== [...newFirstRound].sort().join(',')) throw new RangeError('成員必須與目前的選秀順序完全相同')
  return buildDraftSequence({ type, managerOrder: newFirstRound, rounds: rounds.length })
}

/** 檢查「每一輪的順序」：輪數 = rounds、每輪每位成員剛好一次。回傳錯誤訊息，沒問題回 ''（資料庫 draft_reorder_rounds 做同一套檢查）。 */
export function validateRoundOrders({ roundOrders, members, rounds }) {
  if (!Array.isArray(roundOrders) || !Array.isArray(members) || members.length === 0) return '順位資料不正確'
  if (new Set(members).size !== members.length) return '玩家不能重複'
  if (roundOrders.length !== rounds) return `輪數不正確：需要 ${rounds} 輪，收到 ${roundOrders.length} 輪`
  const want = [...members].sort().join(',')
  for (let i = 0; i < roundOrders.length; i++) {
    const r = roundOrders[i]
    if (!Array.isArray(r) || r.length !== members.length) return `第 ${i + 1} 輪的人數不正確`
    if ([...r].sort().join(',') !== want) return `第 ${i + 1} 輪必須是每位玩家剛好一次`
  }
  return ''
}

/**
 * 「一鍵帶入」：以第 1 輪為基準，把每一輪都重排成S型（偶數輪反序）或順序（每輪同一順序）。回傳每一輪的順序（陣列的陣列）。
 * 盟主決定的編輯畫面用：帶入後每一輪還是可以再手動調整。
 */
export function fillRoundOrders({ type, firstRound, rounds }) {
  if (type !== 'snake' && type !== 'linear') throw new RangeError('只能帶入S型或順序')
  return sequenceToRounds(buildDraftSequence({ type, managerOrder: firstRound, rounds }), firstRound.length)
}

/** 兩份「每一輪的順序」是不是完全一樣 */
export const sameRoundOrders = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((r, i) => sameOrder(r, b[i]))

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

/** 畫面上「這個方式的選秀」標籤：S型選秀／順序選秀／盟主決定 */
export const draftOrderBadge = (v) => DRAFT_ORDER_BADGES[normalizeDraftOrderType(v)]
