import 'server-only'
// 把推播訂閱的 user agent 與推播服務網址整理成人看得懂的裝置名稱，例如「Windows・Chrome」「iPhone・Safari」。純函式，伺服器與前端都能用。
export function deviceLabel(userAgent, endpoint) {
  const ua = String(userAgent || '')
  let os = '未知裝置'
  if (/iPhone/i.test(ua)) os = 'iPhone'
  else if (/iPad/i.test(ua)) os = 'iPad'
  else if (/Android/i.test(ua)) os = 'Android'
  else if (/Windows/i.test(ua)) os = 'Windows'
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac'
  else if (/Linux|X11/i.test(ua)) os = 'Linux'
  let browser = ''
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet'
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox'
  else if (/CriOS|Chrome\//i.test(ua)) browser = 'Chrome'
  else if (/Safari/i.test(ua)) browser = 'Safari'
  if (!browser && /web\.push\.apple\.com/.test(String(endpoint || ''))) browser = 'Safari'
  return browser ? `${os}・${browser}` : os
}
