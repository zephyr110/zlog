"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { PageLoader } from "@/components/ui/page-loader"

/** 项目内容已并入模块面板；保留旧路径给书签与外部链接。 */
export default function AdminProjectsRedirect() {
  const router = useRouter()

  useEffect(() => {
    router.replace("/admin/modules?tab=projects")
  }, [router])

  return <PageLoader />
}
