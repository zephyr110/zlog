/**
 * 数据库连接串校验：唯一权威实现。
 * 渲染层（settings.js）与主进程（main.ts）必须保持一致——两边都引用
 * 这里的规则描述；渲染层无法 import TS 模块，其内联正则与这里同步维护。
 *
 * 只接受 postgres:// / postgresql://（Neon 连接串）；填错会得到晦涩的
 * 连接错误。本地模式不经过这里（databaseUrl 留空即本地 SQLite）。
 */
export function isValidDatabaseUrl(url: string | undefined): boolean {
  return !!url && /^postgres(ql)?:\/\//i.test(url)
}
