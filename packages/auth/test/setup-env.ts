// 单测都用临时 SQLite；父 shell 若导出这些变量，getDb 会优先连到真实 PG。
for (const key of ["ZLOG_DATABASE_URL", "DATABASE_URL", "POSTGRES_URL"]) {
  delete process.env[key]
}
