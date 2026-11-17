'use client'

import { useEffect, useState } from 'react'

// 全站共用的深／淺色主題。選擇存在 localStorage，預設深色。
// 以 <html> 上的 `dark` class 控制（對應 globals.css 的 @custom-variant dark）。
const STORAGE_KEY = 'theme'
const CHANGE_EVENT = 'theme-changed'

export function getStoredTheme() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch (e) {
    return 'dark'
  }
}

export function applyTheme(theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

export function setTheme(theme) {
  applyTheme(theme)
  try { localStorage.setItem(STORAGE_KEY, theme) } catch (e) { }
  // 通知同頁面上其他使用 useTheme 的元件（例如導覽列與頁面各有一顆切換鈕）
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: theme }))
}

/** 讀取並套用目前主題；回傳 { theme, toggleTheme } */
export function useTheme() {
  const [theme, setThemeState] = useState('dark')

  useEffect(() => {
    const stored = getStoredTheme()
    setThemeState(stored)
    applyTheme(stored)

    const onChange = (event) => setThemeState(event.detail)
    window.addEventListener(CHANGE_EVENT, onChange)
    return () => window.removeEventListener(CHANGE_EVENT, onChange)
  }, [])

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')

  return { theme, toggleTheme }
}
