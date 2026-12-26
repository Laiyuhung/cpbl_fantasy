'use client'
// 取代 window.confirm() 的 hook：
//   const { askConfirm, dialog } = useConfirm()
//   if (!(await askConfirm({ title: '刪除公告', message: '確定要刪除這個公告嗎？', confirmText: '刪除', tone: 'danger' }))) return
//   return (<>…{dialog}</>)          // dialog 要放在元件的畫面裡（ConfirmDialog 用 portal，位置不拘）
// 也可以只傳字串（當作 message）。元件卸載時還在等的問題會當作「取消」。
import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmDialog from '@/components/ConfirmDialog'
import { createConfirmGate } from '@/lib/client/confirmGate'

export default function useConfirm() {
  const [req, setReq] = useState(null)
  const gateRef = useRef(null)
  if (!gateRef.current) gateRef.current = createConfirmGate((r) => setReq(r))
  const gate = gateRef.current

  useEffect(() => () => gate.settle(false), [gate])
  const askConfirm = useCallback((arg) => gate.ask(arg), [gate])
  const onConfirm = useCallback(() => gate.settle(true), [gate])
  const onCancel = useCallback(() => gate.settle(false), [gate])

  const dialog = (
    <ConfirmDialog open={!!req} title={req?.title} confirmText={req?.confirmText} cancelText={req?.cancelText} tone={req?.tone} onConfirm={onConfirm} onCancel={onCancel}>
      <p className="whitespace-pre-line break-words">{req?.message}</p>
    </ConfirmDialog>
  )
  return { askConfirm, dialog }
}
