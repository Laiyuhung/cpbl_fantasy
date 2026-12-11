'use client'
import { useRef } from 'react'

// 橫向捲動容器：手機用手指撥動；電腦（滑鼠、手機預覽視窗）也能按住左右拖曳，並支援滑鼠滾輪的上下轉成左右。
// 只有內容比容器寬時才會捲動。拖曳超過 4px 才算拖曳，所以裡面的按鈕和連結仍然點得到。
export default function DragScroll({ className = '', children, ...rest }) {
  const ref = useRef(null)
  const drag = useRef({ down: false, x: 0, left: 0, moved: false })

  const onPointerDown = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return // 觸控交給瀏覽器原生捲動
    const el = ref.current
    if (!el || el.scrollWidth <= el.clientWidth) return
    drag.current = { down: true, x: e.clientX, left: el.scrollLeft, moved: false }
  }
  const onPointerMove = (e) => {
    const d = drag.current
    if (!d.down) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) > 4) d.moved = true
    if (d.moved) ref.current.scrollLeft = d.left - dx
  }
  const end = () => { drag.current.down = false }
  // 拖曳結束時吃掉那一下 click，避免拖完誤觸按鈕
  const onClickCapture = (e) => {
    if (drag.current.moved) { e.stopPropagation(); e.preventDefault(); drag.current.moved = false }
  }

  return (
    <div
      ref={ref}
      className={`${className} cursor-grab select-none active:cursor-grabbing`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerLeave={end}
      onPointerCancel={end}
      onClickCapture={onClickCapture}
      {...rest}
    >
      {children}
    </div>
  )
}
