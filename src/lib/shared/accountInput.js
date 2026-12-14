// 帳號相關輸入的共用檢查（註冊、修改個人資料）
export const MAX_NAME = 30

export function normalizeEmail(v) {
  return typeof v === 'string' ? v.trim().toLowerCase() : ''
}

// 簡單的格式檢查：有 @、網域有點、沒有空白與控制字元、總長 254 以內（真正的驗證靠寄驗證信）
export function isValidEmail(v) {
  return typeof v === 'string' && v.length <= 254 && /^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+$/.test(v)
}

/** 暱稱：去頭尾空白、拿掉控制字元；回傳 { ok, name } 或 { ok:false, error } */
export function cleanName(v) {
  if (typeof v !== 'string') return { ok: false, error: '請填寫暱稱' }
  const name = v.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (!name) return { ok: false, error: '請填寫暱稱' }
  if ([...name].length > MAX_NAME) return { ok: false, error: `暱稱最多 ${MAX_NAME} 個字` }
  return { ok: true, name }
}
