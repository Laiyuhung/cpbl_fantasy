// 衍生數據的共用小工具（原本在多支 route 各寫一份）。

// 官網球員名字會帶 # ◎ ＊ * 這類標記，統一在這裡拿掉
export function cleanPlayerName(name) {
  return String(name || '').replace(/[#◎＊*]/g, '').trim()
}

// 出局數 → 局數字串：4 出局 → "1.1"、9 → "3.0"
export function formatIpFromOuts(outs) {
  const o = Math.max(0, Math.floor(Number(outs) || 0))
  return `${Math.floor(o / 3)}.${o % 3}`
}

// 局數（棒球寫法：6.1 = 6 又 1/3 局）→ 出局數：6.1 → 19、6.2 → 20
export function outsFromIp(ip) {
  const n = Number(ip) || 0
  const whole = Math.floor(n)
  return whole * 3 + Math.round((n - whole) * 10)
}
