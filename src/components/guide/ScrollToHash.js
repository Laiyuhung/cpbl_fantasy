'use client'
// 教學頁載入後捲到網址 #段落：全站 guard 在登入判斷完成前不會渲染頁面內容，
// 瀏覽器載入當下還找不到那個元素，原生的錨點捲動就沒作用（從各頁的「？」連過來會停在章節最上面）。
// 這個元件在內容出現之後才執行，所以能找到元素。
import { useEffect } from 'react'
import { hashTargetId } from '@/lib/shared/guideLinks'

export default function ScrollToHash() {
  useEffect(() => {
    const id = hashTargetId(window.location.hash)
    if (!id) return
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
  }, [])
  return null
}
