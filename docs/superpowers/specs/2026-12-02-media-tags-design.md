# 媒体面板标签分类与搜索 — 设计

日期：2026-12-02
状态：待评审

## 背景与目标

后台媒体面板目前把所有图片按时间平铺，图片一多就难以找到想要的那张。本设计为图片引入**手动标签**，提供按标签分类浏览与筛选，并让文件名搜索同时覆盖标签。适用范围为**媒体管理页 + 编辑器选图弹窗**两处。

用户已确认的产品决策：

1. 标签**手动添加**（不从文章引用自动推导）；
2. 本期**不做批量打标**，只做单张图片打标；
3. **媒体页与选图弹窗都要**支持标签筛选。

## 非目标

- 批量打标 / 多选操作
- 多标签 AND / OR 组合筛选（本期单选）
- 标签重命名或独立管理页（标签随图片生灭，筛选 chips 从数据聚合）
- 选图弹窗内的打标 UI（弹窗只筛选，不打标）
- 博客前台任何标签展示或路由
- 从文章/项目标签自动推导媒体标签

## 存储方案对比

| 方案 | 做法 | 取舍 |
| --- | --- | --- |
| **A. JSON 列（选定）** | `media.tags TEXT NOT NULL DEFAULT '[]'`，与 posts/projects 的 tags 同构；精确筛选用 `%"tag"%` LIKE | 与现有约定一致；迁移一行、零回填；个人博客规模（千级图片）LIKE 全扫无感 |
| B. 关联表 | 新建 `media_tags(filename, tag)` + 索引、JOIN | 更关系型、可索引；但偏离既有标签约定，需要删除清理、更多查询与代码，当前规模不值得 |
| C. 文件名约定 | 从文件名前缀推断标签 | 伪自动标签，脆弱，且违背"手动打标"决策 |

## 数据模型

### 迁移（惰性、增量）

在 `media.ts` 的 `ensureTable` 中追加与 posts 同型的迁移：

```sql
ALTER TABLE media ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
```

对 `/duplicate column/i` 容错忽略。libsql 的增量 `ALTER TABLE ... ADD COLUMN` 会随桌面端 embedded replica 同步，与既有新增列迁移同一路径；历史行迁移后 tags 自动为 `[]`。

### 标签格式与规范化

- 存储：JSON 字符串数组（如 `["cover","dark"]`），数组元素为**小写**。
- 新增 `normalizeMediaTags(input: string[]): string[]`，规则按序：
  1. 每个标签剥离 `"`、`\` 与 ASCII 控制字符（`U+0000–U+001F`）——保证 JSON 内精确 LIKE 匹配不被转义破坏；
  2. 转小写（与文章标签编辑器一致，中文不受影响）；
  3. 复用 `projects.ts` 的 `normalizeTags`：trim、保序去重、最多 8 个、每个最长 24 字符。
- 复用而非复制：在 `projects.ts` 为内部函数 `parseTags` 补 `export`；`media.ts` 从 `./projects` 导入 `normalizeTags` 与 `parseTags`（同包内依赖，projects 不反向依赖 media，无环）。容错解析沿用 `parseTags`（坏 JSON / 非数组 / 非字符串元素 → `[]`）。

## 数据库函数（`packages/database/src/media.ts`）

| 函数 | 变化 |
| --- | --- |
| `MediaMeta` | 增加 `tags: string[]` |
| `MediaFilter` | 增加 `tag?: string` |
| `listMedia` | SELECT 增加 `tags` 列，用 `parseTags` 解析 |
| `filterSql` | tag：`tags LIKE ? ESCAPE '\' COLLATE NOCASE`，参数 `%"${escapeLike(tag)}"%`；q：`(filename LIKE ? ESCAPE '\' COLLATE NOCASE OR tags LIKE ? ESCAPE '\' COLLATE NOCASE)`，两个参数均为转义后的 `%q%` |
| `insertMedia` | 记录类型增加可选 `tags?: string[]`，写入前过 `normalizeMediaTags`，缺省 `[]`（供测试与未来上传携带标签） |
| `setMediaTags(filename, tags)` | 新增。规范化后 `UPDATE media SET tags = ? WHERE filename = ?`；`rowsAffected === 0` 返回 `false`，成功后 `scheduleSync()`，返回 `true` |
| `countMediaTags()` | 新增。`SELECT tags FROM media` 全表聚合，容错解析后按标签计数，按 `count` 降序、`tag` 升序返回 `{ tag: string; count: number }[]`。全库口径，不受当前筛选影响 |

`packages/database/src/index.ts` 增加 `setMediaTags`、`countMediaTags` 的导出；`MediaMeta` / `MediaFilter` 类型扩展自动生效。

## API（`apps/web/src/app/api/upload/route.ts`，全部 `requireAuth`）

### GET（扩展）

新增查询参数：

- `tag`：trim + 小写后作为精确筛选；空串视为未提供。
- 既有 `page` / `pageSize` / `from` / `to` / `q` 不变；`q` 语义扩为"文件名或标签子串"。

响应：

```json
{
  "images": [
    { "name": "a.jpg", "url": "...", "createdAt": "...", "tags": ["cover", "dark"] }
  ],
  "total": 42,
  "page": 1,
  "pageSize": 20,
  "totalPages": 3,
  "tagFacets": [{ "tag": "cover", "count": 12 }]
}
```

- `tagFacets` 为全库聚合（与当前筛选无关），用于筛选 chips。
- 500 错误分支保持既有形状，附加 `tagFacets: []`。

### PATCH（新增）

- 路径：`PATCH /api/upload?filename=<name>`
- Body：`{ "tags": ["cover", "dark"] }`
- 校验：
  - `filename` 缺失 → `400 { error: "filename is required" }`
  - body 非对象或 `tags` 非字符串数组 → `400 { error: "tags must be a string array" }`
  - 未知文件名（`setMediaTags` 返回 false）→ `404 { error: "Not found" }`
- 成功 → `200 { tags: <规范化后的数组> }`

## 前端：媒体页

### `useMediaLibrary`（`apps/web/src/hooks/use-media-library.ts`）

- 新增状态：`tagFilter: string | null`、`tagFacets: MediaTagFacet[]`；`MediaTagFacet` 定义为 `export interface MediaTagFacet { tag: string; count: number }`，从 hook 模块导出，筛选条与页面共用。
- `setTagFilter(tag)`：设置/清除筛选并回到第 1 页。
- `fetchMedia`：URL 增加 `tag` 参数；响应中读取 `tagFacets`（失败时保留上一次成功值）；`MediaFile` 增加 `tags`。
- 新增 `updateFileTags(name, tags: string[])`：只更新当前页 `files` 中对应项（供灯箱保存后局部同步）。
- 刷新后若 `tagFilter` 已不在 `tagFacets` 中（最后一张带该标签的图被删/改标），自动清空 `tagFilter`，避免"空列表 + 幽灵筛选"。

### 标签筛选条（新组件 `media-tag-filter-bar.tsx`）

- Props：`facets: { tag; count }[]`、`value: string | null`、`onChange(tag: string | null)`。
- 当 `facets` 为空且 `value` 为空时不渲染（没有任何标签时界面与现状完全一致）。
- 横向可滚动 chips：`全部` + `tag (count)`；选中项实心主题色（`bg-primary text-primary-foreground`），未选中 `bg-muted` 系；h-7、全圆角、`aria-pressed`。
- 媒体页布局：位于工具栏与网格/列表之间；移动端同一行横向滚动（不放进移动端筛选 Popover）。
- 已有"筛选结果为空"的空态卡补充"清除标签筛选"操作。

### 展示

- 网格卡（`media-grid.tsx`）：文件名下方最多显示 2 个标签 chip，超出显示 `+N`；无标签不占位。
- 列表行（`media-list.tsx`）：文件名后最多 2 个标签 chip，小屏（`<sm`）隐藏。
- 搜索框 placeholder 改为"搜索文件名或标签…"。

### 灯箱打标（`media-lightbox.tsx`）

- `MediaFile` 增加 `tags: string[]`。
- 信息/操作区新增标签编辑：已有标签 chips（每个带移除按钮）+ 输入框（回车添加；组合输入（IME）期间不提交，与既有标签编辑器一致）。
- 添加/移除**立即保存**：乐观更新本地，失败回滚并 toast；保存中禁用输入；保存成功后以 PATCH 响应返回的规范化标签为准。
- 保存调用由页面传入的 `onUpdateTags(file, tags): Promise<boolean>`（内部走 PATCH）；成功后 `updateFileTags` 局部同步 + 静默刷新当前页与 facets。若保存后图片不再匹配当前标签筛选而从列表消失，属预期。

## 前端：选图弹窗（`media-picker-dialog.tsx`）

- 数据：`pageSize = 24`；`q`（防抖 400ms，复用 `useDebouncedValue`）、`tag`、`page` 状态；列表按页**追加**。
- UI：顶部搜索框 + 紧凑版 `MediaTagFilterBar`；筛选变化重置并拉第 1 页；底部「加载更多」拉下一页（加载中禁用）。
- 上传 tab 与选图回调不变；弹窗内**不提供**打标。

## i18n（`apps/web/src/lib/i18n/admin.ts`，zh / en 同步）

新增键（zh / en 必须同时添加，i18n 一致性测试会校验）：

| key | zh | en |
| --- | --- | --- |
| `admin.mediaTags` | 标签 | Tags |
| `admin.allTags` | 全部 | All |
| `admin.addTagPlaceholder` | 输入标签后回车 | Type a tag, press Enter |
| `admin.editTags` | 编辑标签 | Edit tags |
| `admin.removeTag` | 移除标签 | Remove tag |
| `admin.clearTagFilter` | 清除标签筛选 | Clear tag filter |
| `admin.loadMore` | 加载更多 | Load more |
| `admin.tagFilterAria` | 按标签筛选 | Filter by tag |

修改既有 `admin.searchMedia` 文案为「搜索文件名或标签…」/「Search name or tag…」。i18n 一致性测试须保持通过。

## 错误处理

- GET 失败：沿用现有 `apiError` 横幅；chips 使用上一次成功的 facets。
- PATCH 失败：复用现有 toast，回滚乐观更新。
- 401：沿用 `apiFetch` 既有处理路径。

## 测试

### 数据库（新增 `packages/database/test/media-tags.test.ts`，临时文件 libsql + 动态 import）

1. 旧 schema（无 tags 列）迁移后 `listMedia` 正常，历史行 `tags === []`。
2. `insertMedia` 带 tags → 读回解析正确；缺省为 `[]`。
3. 标签精确筛选：`cat` 命中 `["cat"]`，不命中 `["catalog"]`。
4. `q` 命中文件名或标签子串（如 `cover` 命中标签 `cover`，`jpg` 命中文件名）。
5. `countMedia` 与 tag 筛选组合。
6. `setMediaTags` 规范化：trim、小写、去重、剥引号/反斜杠/控制字符、8×24 上限；未知文件名返回 false。
7. `countMediaTags` 计数与排序（count 降序、tag 升序）。

### 端到端（实现阶段手工验证）

在**独立临时实例**上验证，不接触用户 Turso 图库：临时目录 + `TURSO_DATABASE_URL=file:<tmp>` 起 Next 实例（端口先确认空闲，建议 3410），预置管理员，上传 3 张测试图 → 打标 → 验证 chips 计数、标签筛选、文件名/标签搜索、灯箱增删标签、选图弹窗筛选与加载更多 → 清理临时目录。

### 回归

- web lint + typecheck + 全量测试（提交钩子自动执行）。
- projects 标签既有测试保持不变。

## 兼容性

- 既有图片迁移后 tags 全为 `[]`，chips 不出现，媒体页行为与现状一致。
- 上传（POST）与删除（DELETE）接口不变；删除图片时其标签随行消失，facets 自然更新。
- 桌面端：embedded replica 按行同步新增列，无需额外迁移步骤。
