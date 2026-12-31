import 'server-only'
// 手動登錄選秀（離線登錄，#503／#511）的對外入口：route 與其他領域只能 import 這個檔（規範見 docs/architecture/domains.md）。
export { getOfflineDraft, startOfflineDraft, saveOfflineDraft, submitOfflineDraft, discardOfflineDraft, hasOfflineDraft, MANUAL_ENTRY } from './service'
