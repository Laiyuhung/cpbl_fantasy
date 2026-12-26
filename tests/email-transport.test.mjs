import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import nodemailer from 'nodemailer'

// nodemailer 7 → 11（#406）：不寄信，把 createTransport 換成 streamTransport（真的組信、不連線），
// 固定「站上每一種信組出來的 From／To／Subject／內容」與 transport 設定，升級或日後改 email.js 時才看得出變動。
process.env.EMAIL_USER = 'sender@example.test'
process.env.EMAIL_PASS = 'not-a-real-password'

const realCreate = nodemailer.createTransport
const created = []
nodemailer.createTransport = (opts) => {
  created.push(opts)
  return realCreate({ streamTransport: true, buffer: true })
}
after(() => { nodemailer.createTransport = realCreate })

const mail = await import('../src/lib/server/email.js')

const raw = (info) => info.message.toString('utf8')
const header = (text, name) => new RegExp(`^${name}: (.*)$`, 'mi').exec(text)?.[1]?.trim()
// 信件本文是 quoted-printable：先還原再比對內容
const decodedBody = (text) => {
  const body = text.slice(text.search(/\r?\n\r?\n/)).replace(/=\r?\n/g, '')
  return Buffer.from(body.replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')
}
// 主旨可能折成多行、混用 B（base64）與 Q 編碼：先接回一行，再把每個 encoded-word 還原
const decodedSubject = (text) => {
  const lines = text.split(/\r?\n/)
  const i = lines.findIndex((l) => /^Subject:/i.test(l))
  if (i < 0) return undefined
  let line = lines[i].replace(/^Subject:/i, '')
  for (let k = i + 1; k < lines.length && /^[ \t]/.test(lines[k]); k++) line += lines[k]
  // 相鄰 encoded-word 之間的空白不算內容，所以把每個 encoded-word 連同後面的空白一起還原
  return line.trim().replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=\s*/gi, (_, enc, data) => (enc.toUpperCase() === 'B'
    ? Buffer.from(data, 'base64').toString('utf8')
    : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (__, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')))
}

const cases = [
  ['交易通知', () => mail.sendTradeNotificationEmail('to@example.test', '交易通知', '你有一筆新的交易'), '交易通知', ['你有一筆新的交易']],
  ['註冊驗證信', () => mail.sendVerificationEmail('to@example.test', 'https://x.test/verify?token=abc', '小明'), null, ['https://x.test/verify?token=abc', '小明']],
  ['暫時密碼', () => mail.sendPasswordResetEmail('to@example.test', '小明', 'Temp1234'), null, ['Temp1234', '小明']],
  ['重設密碼連結', () => mail.sendPasswordResetLinkEmail('to@example.test', '小明', 'https://x.test/reset?token=abc'), null, ['https://x.test/reset?token=abc']],
  ['解除鎖定', () => mail.sendLoginUnlockEmail('to@example.test', '小明', 'https://x.test/unlock?token=abc'), null, ['https://x.test/unlock?token=abc']],
  ['信箱變更通知', () => mail.sendEmailChangedNoticeEmail('to@example.test', '小明', 'new@example.test'), 'CPBL Fantasy - 你的帳號信箱已變更', ['ne***@example.test']],
  ['帳號已存在通知', () => mail.sendAccountExistsEmail('to@example.test', '小明', 'https://x.test/login', 'https://x.test/forgot'), null, ['https://x.test/login', 'https://x.test/forgot']],
]

for (const [name, send, subject, contains] of cases) {
  test(`${name}：From 是寄件帳號、To 是收件者、有主旨、HTML 內容含必要字串`, async () => {
    const info = await send()
    const text = raw(info)
    assert.equal(header(text, 'From'), 'sender@example.test')
    assert.equal(header(text, 'To'), 'to@example.test')
    assert.deepEqual(info.envelope, { from: 'sender@example.test', to: ['to@example.test'] })
    assert.match(header(text, 'Content-Type'), /^text\/html; charset=utf-8/i)
    const sub = decodedSubject(text)
    assert.ok(sub && sub.length > 0, '有主旨')
    if (subject) assert.equal(sub, subject)
    const body = decodedBody(text)
    for (const s of contains) assert.ok(body.includes(s), `信件內容應含 ${s}`)
  })
}

test('transport 設定：gmail 服務、帳密、三個逾時，而且同一組帳號只建立一次', () => {
  assert.equal(created.length, 1, '同一組帳號重用同一個 transport')
  assert.deepEqual(created[0], {
    service: 'gmail',
    auth: { user: 'sender@example.test', pass: 'not-a-real-password' },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  })
})

test('收件地址格式錯誤：sendMail 的錯誤原樣丟出來（呼叫端的 try/catch 負責記錄），不被 email.js 吞掉', async () => {
  // nodemailer 11 起，格式不合的地址（例如網域有連續的點）直接以 EENVELOPE 拒絕，7.x 會照寄
  await assert.rejects(() => mail.sendVerificationEmail('a@b..com', 'https://x.test/v', '小明'), (e) => e.code === 'EENVELOPE')
})

test('帳密沒設定：丟明確的錯誤訊息，不建立 transport', async () => {
  const user = process.env.EMAIL_USER
  delete process.env.EMAIL_USER
  const before = created.length
  try {
    await assert.rejects(() => mail.sendVerificationEmail('to@example.test', 'https://x.test/v', '小明'), /EMAIL_USER 或 EMAIL_PASS 未設定/)
    assert.equal(created.length, before)
  } finally { process.env.EMAIL_USER = user }
})
