// site — zh/en translation dictionary (split by domain)

import type { LocaleMessages } from "./locale-messages"

const zh = {

heroTitleLine1: "思考、想法",
heroTitleLine2: "和故事。",
heroSubtitle:
  "一个探索技术、编程和构建 Web 的个人空间。",
heroTerminalAlt: "zephyr110 的终端简介动画",
articlesPublished: (n: number) => `${n} 篇文章`,
latestPosts: "最新文章",
viewAll: "查看全部",
latest: "最新",
readMore: "阅读全文",
archive: "归档",
yearPosts: (n: number) => `${n} 篇文章`,
yearNav: "年份导航",
backToTop: "回到顶部",
browsePosts: "浏览文章",
loading: "加载中...",
backToPosts: "← 返回文章列表",
notFound: "未找到",
noPosts: "暂无文章",
noPostsDesc: "第一篇文章即将发布，敬请期待。",
topics: "分类",
clearFilter: "清除筛选",
noMatchPosts: "没有匹配的文章",
noMatchPostsDesc: (tag: string) =>
  `没有标记为「${tag}」的文章，请尝试选择其他主题。`,
noSearchMatchDesc: (q: string) =>
  `没有找到匹配「${q}」的文章，换个关键词试试。`,
contentHits: (n: number) => `正文命中 ${n} 篇`,
postsCount: (n: number) => `${n} 篇文章`,
postsTagged: (tag: string) => `标签为「${tag}」的文章`,
postsTaggedDesc: (tag: string) => `所有标记为「${tag}」的博客文章。`,
home: "首页",
about: "关于",
projects: "项目",
navigate: "导航",
links: "链接",
more: "更多",
searchPosts: "搜索文章...",
switchToLanguage: (name: string) => `切换到 ${name}`,
noTopics: "暂无分类",
desktopMode: "桌面模式",
desktopReading: "阅读",
desktopWriting: "写作",
desktopLeaveUnsaved: "有未保存的修改，继续将丢失这些修改",
yearExpandAll: "展开全部",
yearCollapseAll: "折叠全部",
openMenu: "打开菜单",
closeMenu: "关闭菜单",
collapseSidebar: "收起侧栏",
expandSidebar: "展开侧栏",

} as const

const en = {


heroTitleLine1: "Thoughts, ideas",
heroTitleLine2: "and stories.",
heroSubtitle:
  "A personal space for exploring technology, programming, and the craft of building things on the web.",
heroTerminalAlt: "zephyr110's animated terminal intro",
articlesPublished: (n: number) =>
  `${n} ${n === 1 ? "article" : "articles"}`,
latestPosts: "Latest posts",
viewAll: "View all",
latest: "Latest",
readMore: "Read more",
archive: "Archive",
yearPosts: (n: number) => `${n} ${n === 1 ? "post" : "posts"}`,
yearNav: "Jump to year",
backToTop: "Back to top",
browsePosts: "Browse articles",
loading: "Loading...",
backToPosts: "← Back to all posts",
notFound: "Not Found",
noPosts: "No posts yet",
noPostsDesc: "The first article is on its way. Check back soon.",
topics: "Topics",
clearFilter: "Clear filter",
noMatchPosts: "No matching posts",
noMatchPostsDesc: (tag: string) =>
  `No posts tagged with "${tag}". Try selecting a different topic.`,
noSearchMatchDesc: (q: string) =>
  `No articles match "${q}". Try a different keyword.`,
contentHits: (n: number) =>
  `${n} ${n === 1 ? "post" : "posts"} found in content`,
postsCount: (n: number) => `${n} ${n === 1 ? "post" : "posts"}`,
postsTagged: (tag: string) => `Posts tagged "${tag}"`,
postsTaggedDesc: (tag: string) => `All blog posts tagged with "${tag}".`,
home: "Home",
about: "About",
projects: "Projects",
navigate: "Navigate",
links: "Links",
more: "More",
searchPosts: "Search posts...",
switchToLanguage: (name: string) => `Switch to ${name}`,
noTopics: "No topics",
desktopMode: "Desktop mode",
desktopReading: "Reading",
desktopWriting: "Writing",
desktopLeaveUnsaved: "Unsaved changes will be lost if you continue",
    
yearExpandAll: "Expand all",
yearCollapseAll: "Collapse all",
openMenu: "Open menu",
closeMenu: "Close menu",
collapseSidebar: "Collapse sidebar",
expandSidebar: "Expand sidebar",
} as const satisfies LocaleMessages<typeof zh>

export const site = { zh, en }
