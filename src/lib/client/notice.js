// 全站共用的結果提示（取代 alert()）：在任何 client 程式裡呼叫
//   import { notify } from '@/lib/client/notice'
//   notify({ type: 'error', title: '操作失敗', message: '原因…' })           // 預設停留 4.5 秒
//   notify({ type: 'success', title: '已更新', moves: [{ name, from, to }] }, 6000)
// type：'success'｜'error'｜'drop'｜'info'。畫面由 layout 裡的 <NoticeHost /> 負責顯示（components/NoticeHost.js）。
const listeners = new Set()

export function notify(notice, ms = 4500) {
  listeners.forEach((fn) => fn(notice, ms))
}

export function subscribeNotice(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
