import 'server-only'
// 網站內容管理領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export {
  assertAnnouncementAdmin, listAnnouncements, createAnnouncement, updateAnnouncement, removeAnnouncement,
  listFeedback, replyFeedback, getPhotoPrivacy, setPhotoPrivacy,
} from './service'
