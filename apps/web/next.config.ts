import path from "node:path"
import type { NextConfig } from "next"

const isExport = process.env.NEXT_EXPORT === "true"
const isDesktop = process.env.NEXT_DESKTOP === "true"

const nextConfig: NextConfig = {
  // 桌面开关的唯一来源：NEXT_PUBLIC_* 只在构建期内联，运行时注入影响不到
  // SSR/客户端；从 NEXT_DESKTOP 派生，避免 prepare-standalone 与根 build:desktop 漂移。
  env: {
    NEXT_PUBLIC_DESKTOP: isDesktop ? "1" : "0",
  },
  ...(isExport
    ? {
        output: "export" as const,
        images: { unoptimized: true },
      }
    : isDesktop
      ? {
          // Desktop only — self-contained server for the Electron shell.
          output: "standalone" as const,
        }
      : {
        // Server/Vercel only. /category/* 不走配置重定向：它由页面自己
        // 校验分类是否还在导航里（删掉的分类直接 404，见
        // apps/web/src/app/category/[name]/page.tsx），这条路径在导出/
        // 桌面构建里也必须一致。
        // /admin has no root page (only /admin/login, /admin/dashboard …),
        // so a bare /admin visit 404s — send visitors to the login page.
        async redirects() {
          return [
            {
              // 系列 tag（series-*）只是连载的元数据入口——旧的标签页
              // 链接一律永久搬到系列页。三处一致：这里 + vercel.json +
              // tags/[tag] 页面的 permanentRedirect 兜底（桌面/导出构建）。
              source: "/tags/series-:name",
              destination: "/series/:name",
              permanent: true,
            },
            {
              source: "/admin",
              destination: "/admin/login",
              permanent: false,
            },
          ]
        },
      }),
  // pnpm 把 @zlog/* 链接成 symlink；transpilePackages 让 Turbopack 编译并
  // 监听它们的真实路径（否则 dev 下改 packages/* 不生效）。next-mdx-remote
  // 是 admin 预览端 serialize()+MDXRemote 在 Turbopack 下的需要。
  transpilePackages: [
    "@zlog/database",
    "@zlog/core",
    "@zlog/auth",
    "next-mdx-remote",
  ],
  // sharp 的 .node 原生二进制在 Vercel 服务端 chunk 里会加载失败（/api/upload 500）。
  serverExternalPackages: ["sharp", "undici"],
  // 显式钉住 workspace 根：自动探测会向上找到 ~/ 的孤儿 lockfile，root 排除
  // packages/* 后 @zlog/* 无法解析。
  turbopack: {
    root: path.join(__dirname, "../.."),
  },
}

export default nextConfig
