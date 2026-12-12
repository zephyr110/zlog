import { redirect } from "next/navigation"

/** 项目内容已并入模块面板；旧路径给书签与外部链接做服务端跳转，
 *  无 JS 也能走（静态导出会落成 meta refresh）。 */
export default function AdminProjectsRedirect() {
  redirect("/admin/modules?tab=projects")
}
