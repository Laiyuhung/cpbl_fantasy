import 'server-only'
import nodemailer from 'nodemailer'

// 使用者自己填的文字（暱稱等）放進信件 HTML 前一律跳脫，避免有人用別人的信箱註冊、把暱稱寫成連結來釣魚
export function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

let cachedTransport = null

function getTransporter() {
  const user = process.env.EMAIL_USER
  const pass = process.env.EMAIL_PASS

  if (!user || !pass) {
    throw new Error('EMAIL_USER 或 EMAIL_PASS 未設定在環境變數中')
  }

  // 重用同一個 transport（帳號沒變就不重建），並設定逾時：SMTP 預設要等好幾分鐘，會讓請求一直卡住
  if (!cachedTransport || cachedTransport.user !== user || cachedTransport.pass !== pass) {
    cachedTransport = {
      user,
      pass,
      transporter: nodemailer.createTransport({
        service: 'gmail',
        auth: { user, pass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      }),
    }
  }
  return { user, transporter: cachedTransport.transporter }
}

/**
 * 所有信件共用的版型：深色頭部 + 白色內容卡片 + 頁尾。
 * 內容區塊使用 inline style，確保各家信箱（Gmail/Outlook）顯示一致。
 */
function renderEmailLayout({ heading, bodyHtml }) {
  const year = new Date().getFullYear()
  return `
  <!DOCTYPE html>
  <html lang="zh-Hant">
    <head>
      <meta name="color-scheme" content="light only">
    </head>
    <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Microsoft JhengHei','PingFang TC',Arial,sans-serif;">
      <div style="max-width:600px;margin:0 auto;padding:24px 16px;">
        <!-- Header -->
        <div style="background-color:#0f172a;background-image:linear-gradient(135deg,#0f172a 0%,#0c4a6e 100%);border-radius:14px 14px 0 0;padding:28px 24px;text-align:center;">
          <div style="display:inline-block;width:44px;height:44px;line-height:44px;border-radius:12px;background:linear-gradient(135deg,#22d3ee,#0284c7);font-size:24px;">&#9918;</div>
          <h1 style="color:#ffffff;margin:12px 0 0;font-size:22px;letter-spacing:2px;">CPBL FANTASY</h1>
        </div>
        <!-- 青色分隔線 -->
        <div style="height:4px;background:linear-gradient(90deg,#22d3ee,#0284c7);"></div>
        <!-- Content -->
        <div style="background:#ffffff;border-radius:0 0 14px 14px;padding:32px 28px;color:#334155;line-height:1.8;font-size:15px;">
          ${heading ? `<h2 style="margin:0 0 16px;color:#0f172a;font-size:19px;">${escapeHtml(heading)}</h2>` : ''}
          ${bodyHtml}
        </div>
        <!-- Footer -->
        <div style="text-align:center;margin-top:20px;color:#94a3b8;font-size:12px;line-height:1.8;">
          <p style="margin:0;">&copy; ${year} CPBL Fantasy. All rights reserved.</p>
          <p style="margin:4px 0 0;">這是系統自動寄送的信件，請勿直接回覆。</p>
        </div>
      </div>
    </body>
  </html>`
}

/** 置中的主要行動按鈕 */
function renderButton(href, label) {
  return `
    <div style="text-align:center;margin:28px 0;">
      <a href="${href}" style="display:inline-block;padding:14px 36px;background:#0891b2;color:#ffffff !important;text-decoration:none;border-radius:10px;font-weight:bold;font-size:15px;">${escapeHtml(label)}</a>
    </div>`
}

/** 琥珀色提醒框 */
function renderWarning(html) {
  return `
    <div style="background:#fffbeb;border-left:4px solid #f59e0b;border-radius:0 8px 8px 0;padding:12px 16px;margin:20px 0;color:#92400e;font-size:13px;">
      ${html}
    </div>`
}

/** 通用通知信的完整 HTML（亦供預覽/測試使用） */
export function renderNotificationEmailHtml(subject, message) {
  return renderEmailLayout({ heading: subject.replace(/^CPBL Fantasy\s*-\s*/, ''), bodyHtml: message })
}

/** 通用通知信（交易通知等）：將內容包進共用版型 */
export async function sendTradeNotificationEmail(to, subject, message) {
  const { user, transporter } = getTransporter()

  const info = await transporter.sendMail({
    from: user,
    to,
    subject,
    html: renderNotificationEmailHtml(subject, message),
  })
  return info
}

/** 信箱驗證信的完整 HTML（亦供預覽/測試使用） */
export function renderVerificationEmailHtml(verificationLink, userName) {
  const bodyHtml = `
    <p style="margin:0 0 8px;">${escapeHtml(userName)} 你好！&#128075;</p>
    <p style="margin:0;">感謝你註冊 CPBL Fantasy。請點擊下方按鈕驗證你的電子信箱，完成註冊：</p>
    ${renderButton(verificationLink, '驗證電子信箱')}
    <p style="margin:0 0 6px;color:#64748b;font-size:13px;">或複製以下連結到瀏覽器開啟：</p>
    <p style="background:#f8fafc;border:1px solid #e2e8f0;padding:10px 12px;border-radius:8px;word-break:break-all;font-size:12px;color:#475569;margin:0;">
      ${verificationLink}
    </p>
    ${renderWarning('<strong>&#9888;&#65039; 請注意：</strong>驗證連結將於 24 小時後失效。如果這不是你本人註冊的帳號，請忽略這封信。')}
    <p style="margin:16px 0 8px;">完成驗證後，你就可以：</p>
    <table role="presentation" style="border-collapse:collapse;width:100%;">
      ${['建立或加入夢幻聯盟', '管理你的球隊陣容', '與其他玩家進行球員交易', '追蹤你的球隊戰績']
        .map(item => `<tr><td style="padding:4px 0;font-size:14px;color:#334155;">&#9989;&nbsp;&nbsp;${item}</td></tr>`)
        .join('')}
    </table>
    <p style="margin:20px 0 0;">CPBL Fantasy 團隊 敬上</p>`

  return renderEmailLayout({ heading: '歡迎加入 CPBL Fantasy！', bodyHtml })
}

/** 信箱驗證信 */
export async function sendVerificationEmail(to, verificationLink, userName) {
  const { user, transporter } = getTransporter()

  const info = await transporter.sendMail({
    from: user,
    to,
    subject: 'CPBL Fantasy - 信箱驗證',
    html: renderVerificationEmailHtml(verificationLink, userName),
  })
  return info
}

/** 密碼重設信的完整 HTML（亦供預覽/測試使用） */
export function renderPasswordResetEmailHtml(userName, tempPassword) {
  const bodyHtml = `
    <p style="margin:0 0 8px;">${userName ? `${escapeHtml(userName)} 你好，` : '你好，'}</p>
    <p style="margin:0;">我們收到你重設密碼的申請，已為你產生一組臨時密碼：</p>
    <div style="text-align:center;margin:26px 0;">
      <div style="display:inline-block;background:#ecfeff;border:2px dashed #06b6d4;border-radius:12px;padding:16px 40px;">
        <div style="font-size:12px;color:#0e7490;letter-spacing:1px;margin-bottom:4px;">臨時密碼</div>
        <div style="font-size:30px;font-weight:bold;color:#0f172a;letter-spacing:8px;font-family:Consolas,monospace;">${tempPassword}</div>
      </div>
    </div>
    <p style="margin:0;">請使用這組臨時密碼登入，登入後系統會要求你立即設定新密碼。</p>
    ${renderWarning('<strong>&#128274; 安全提醒：</strong>如果你沒有申請重設密碼，表示有人嘗試存取你的帳號，請盡快登入並更改密碼。')}
    <p style="margin:16px 0 0;">CPBL Fantasy 團隊 敬上</p>`

  return renderEmailLayout({ heading: '密碼重設', bodyHtml })
}

/** 密碼重設信：臨時密碼以大字號票券樣式呈現 */
export async function sendPasswordResetEmail(to, userName, tempPassword) {
  const { user, transporter } = getTransporter()

  const info = await transporter.sendMail({
    from: user,
    to,
    subject: 'CPBL Fantasy - 密碼重設通知',
    html: renderPasswordResetEmailHtml(userName, tempPassword),
  })
  return info
}

/** 密碼重設連結信的完整 HTML（亦供預覽/測試使用）：點連結自己設定新密碼，不會動到現有密碼 */
export function renderPasswordResetLinkEmailHtml(userName, resetLink) {
  const bodyHtml = `
    <p style="margin:0 0 8px;">${userName ? `${escapeHtml(userName)} 你好，` : '你好，'}</p>
    <p style="margin:0;">我們收到你重設密碼的申請。請點下方按鈕，設定一組新密碼：</p>
    ${renderButton(resetLink, '設定新密碼')}
    <p style="margin:0;font-size:13px;color:#64748b;">按鈕無法點擊時，請複製以下連結到瀏覽器：</p>
    <p style="margin:6px 0 0;word-break:break-all;font-size:12px;color:#0e7490;">${resetLink}</p>
    ${renderWarning('<strong>&#128274; 安全提醒：</strong>這個連結 1 小時內有效，而且只能使用一次。<strong>如果你沒有申請重設密碼，請直接忽略這封信</strong>，你目前的密碼不會有任何改變。')}
    <p style="margin:16px 0 0;">CPBL Fantasy 團隊 敬上</p>`

  return renderEmailLayout({ heading: '重設密碼', bodyHtml })
}

/** 密碼重設連結信 */
export async function sendPasswordResetLinkEmail(to, userName, resetLink) {
  const { user, transporter } = getTransporter()

  const info = await transporter.sendMail({
    from: user,
    to,
    subject: 'CPBL Fantasy - 重設密碼連結',
    html: renderPasswordResetLinkEmailHtml(userName, resetLink),
  })
  return info
}


/** 登入鎖定解鎖信的完整 HTML：同一個信箱連續輸錯密碼被暫時鎖住時寄給帳號本人 */
export function renderLoginUnlockEmailHtml(userName, unlockLink) {
  const bodyHtml = `
    <p style="margin:0 0 8px;">${userName ? `${escapeHtml(userName)} 你好，` : '你好，'}</p>
    <p style="margin:0;">你的帳號剛剛連續輸入錯誤的密碼，為了保護帳號，已暫時鎖住登入 15 分鐘。如果是你本人，可以點下方按鈕立刻解除鎖定：</p>
    ${renderButton(unlockLink, '解除登入鎖定')}
    <p style="margin:0;font-size:13px;color:#64748b;">按鈕無法點擊時，請複製以下連結到瀏覽器：</p>
    <p style="margin:6px 0 0;word-break:break-all;font-size:12px;color:#0e7490;">${unlockLink}</p>
    ${renderWarning('<strong>&#128274; 安全提醒：</strong>這個連結 1 小時內有效，而且只能使用一次。<strong>如果不是你本人輸入的，請不要點，也建議到登入頁用「忘記密碼」重設密碼</strong>；你的密碼不會因為這封信而改變，15 分鐘後鎖定也會自動解除。')}
    <p style="margin:16px 0 0;">CPBL Fantasy 團隊 敬上</p>`

  return renderEmailLayout({ heading: '登入已暫時鎖定', bodyHtml })
}

/** 登入鎖定解鎖信 */
export async function sendLoginUnlockEmail(to, userName, unlockLink) {
  const { user, transporter } = getTransporter()

  const info = await transporter.sendMail({
    from: user,
    to,
    subject: 'CPBL Fantasy - 登入已暫時鎖定（可立即解除）',
    html: renderLoginUnlockEmailHtml(userName, unlockLink),
  })
  return info
}

/** 信箱被更換的通知（寄給「舊信箱」）：不是本人操作時可以立刻發現並處理 */
export function renderEmailChangedNoticeHtml(userName, newEmail) {
  const masked = String(newEmail || '').replace(/^(.{2}).*(@.*)$/, '$1***$2')
  const bodyHtml = `
    <p style="margin:0 0 8px;">${escapeHtml(userName)} 你好！</p>
    <p style="margin:0;">你的 CPBL Fantasy 帳號剛剛把登入信箱改成 <strong>${escapeHtml(masked)}</strong>（新信箱還需要驗證才會生效）。</p>
    ${renderWarning('<strong>&#9888;&#65039; 如果這不是你本人操作的：</strong>請立刻用「忘記密碼」重設密碼，並聯絡網站管理員。如果是你自己改的，請忽略這封信。')}
    <p style="margin:20px 0 0;">CPBL Fantasy 團隊 敬上</p>`
  return renderEmailLayout({ heading: '帳號信箱已變更', bodyHtml })
}

export async function sendEmailChangedNoticeEmail(to, userName, newEmail) {
  const { user, transporter } = getTransporter()
  return transporter.sendMail({
    from: user,
    to,
    subject: 'CPBL Fantasy - 你的帳號信箱已變更',
    html: renderEmailChangedNoticeHtml(userName, newEmail),
  })
}

/** 「這個信箱已經有帳號」的通知：有人用已註冊的信箱再註冊時寄給帳號本人（註冊畫面不透露信箱是否已註冊） */
export function renderAccountExistsEmailHtml(userName, loginLink, resetLink) {
  const bodyHtml = `
    <p style="margin:0 0 8px;">${userName ? `${escapeHtml(userName)} 你好，` : '你好，'}</p>
    <p style="margin:0;">剛剛有人用這個電子信箱嘗試註冊 CPBL Fantasy，但這個信箱已經有帳號了，所以<strong>沒有建立新的帳號</strong>。</p>
    <p style="margin:12px 0 0;">如果是你本人，直接登入就可以；忘記密碼的話可以重設：</p>
    ${renderButton(loginLink, '前往登入')}
    <p style="margin:0;font-size:13px;color:#64748b;">忘記密碼：</p>
    <p style="margin:6px 0 0;word-break:break-all;font-size:12px;color:#0e7490;">${resetLink}</p>
    ${renderWarning('<strong>&#128274; 安全提醒：</strong>如果不是你本人操作，可以忽略這封信，你的帳號與密碼都不會有任何改變。')}
    <p style="margin:16px 0 0;">CPBL Fantasy 團隊 敬上</p>`

  return renderEmailLayout({ heading: '這個信箱已經註冊過了', bodyHtml })
}

export async function sendAccountExistsEmail(to, userName, loginLink, resetLink) {
  const { user, transporter } = getTransporter()

  const info = await transporter.sendMail({
    from: user,
    to,
    subject: 'CPBL Fantasy - 這個信箱已經有帳號',
    html: renderAccountExistsEmailHtml(userName, loginLink, resetLink),
  })
  return info
}
