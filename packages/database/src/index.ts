export { getDb, closeDb } from "./db"
export type { Db, Dialect } from "./db"
export {
  getAllPosts,
  getPublishedPosts,
  getPublishedCount,
  getPostBySlug,
  savePost,
  deletePost,
  movePost,
  setPostPinned,
  setPostVisible,
  getHomepageLatestPosts,
  getAllTags,
  getPostsByCategory,
  getPostsByTag,
  tagMatchesCategory,
  searchPublishedPosts,
  listPostTitles,
} from "./content"
export {
  insertPostRevision,
  migratePostRevisions,
  listPostRevisions,
  getPostRevision,
  samePostContent,
  parseRevisionId,
  REVISION_LIMIT,
} from "./revisions"
export type { PostRevision, PostRevisionSummary } from "./revisions"
export { getUserByUsername, setUserPassword, setUserRecoveryHash } from "./users"
export {
  insertRefreshToken,
  findRefreshTokenByHash,
  claimRefreshToken,
  revokeRefreshFamily,
  revokeUserRefreshTokens,
  pruneExpiredRefreshTokens,
} from "./refresh-tokens"
export type { RefreshTokenRecord, NewRefreshToken } from "./refresh-tokens"
export {
  getLockoutState,
  recordLoginFailure,
  clearLoginFailures,
} from "./lockout"
export type { LockoutState } from "./lockout"
export {
  insertMedia,
  setMediaSha,
  listMedia,
  countMedia,
  getMediaData,
  deleteMedia,
  setMediaTags,
  countMediaTags,
} from "./media"
export type { MediaRecord, MediaMeta } from "./media"
export { getSiteSettings, upsertSiteSettings } from "./site-settings"
export type {
  SiteSettingsRecord,
  SiteSettingsUpdate,
  NavCategoryRecord,
} from "./site-settings"
export {
  listProjects,
  listVisibleProjects,
  createProject,
  updateProject,
  deleteProject,
  moveProject,
  normalizeTags,
} from "./projects"
export type { Project, ProjectInput, ProjectUpdate } from "./projects"
export {
  insertAiRadarItems,
  listAiRadarCandidateItems,
  markAiRadarItemsDigested,
  deleteAiRadarItemsOlderThan,
  upsertAiRadarDigest,
  replaceAiRadarDigest,
  getAiRadarDigestByDate,
  listAiRadarDigests,
  getAiRadarConfig,
  updateAiRadarConfig,
  recordAiRadarRun,
} from "./ai-radar"
export type {
  AiRadarTrack,
  AiLlmProvider,
  AiRadarRunStatus,
  NewAiRadarItem,
  AiRadarItem,
  AiRadarDigest,
  AiRadarConfig,
  AiRadarConfigUpdate,
} from "./ai-radar"
export {
  getCommentsByPost,
  getReplyTarget,
  getRepliesToComments,
  createComment,
  createReply,
  listAdminComments,
  countUnreadComments,
  markCommentRead,
  deleteComment,
  consumeRateLimit,
  ipRateScope,
  postRateScope,
  GLOBAL_RATE_SCOPE,
  RATE_LIMIT_IP_WINDOW_MS,
  RATE_LIMIT_IP_MAX,
  RATE_LIMIT_POST_WINDOW_MS,
  RATE_LIMIT_POST_MAX,
  RATE_LIMIT_GLOBAL_WINDOW_MS,
  RATE_LIMIT_GLOBAL_MAX,
} from "./comments"
export type {
  CommentRecord,
  AdminCommentRecord,
  AdminCommentPage,
} from "./comments"
// Re-export domain logic from core for backwards compatibility.
export { slugify, computeReadingStats } from "@zlog/core"
export type { Post, PostSummary } from "@zlog/core"
export type { UserRecord } from "./users"
export {
  upsertMonthlyAnalytics,
  listArchivedMonths,
  earliestArchivedMonth,
  aggregateMonthlyAnalytics,
  monthlyDimensionRows,
} from "./analytics"
export type { AnalyticsDimensionRows } from "./analytics"
