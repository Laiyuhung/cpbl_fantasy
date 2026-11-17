// 整頁載入畫面：全站統一的樣式（青色轉圈，跟隨深／淺色主題）。
export default function PageLoader({ text = '載入中…', fullScreen = false }) {
  return (
    <div className={`${fullScreen ? 'min-h-screen' : 'min-h-[70vh]'} flex items-center justify-center p-8`}>
      <div className="text-center">
        <div className="w-14 h-14 mx-auto mb-5 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-slate-500 dark:text-slate-400">{text}</p>
      </div>
    </div>
  )
}
