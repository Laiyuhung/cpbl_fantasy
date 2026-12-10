'use client'
import { useEffect } from 'react'

// 註冊 Service Worker（推播要用）。只註冊、不快取任何內容。
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  }, [])
  return null
}
