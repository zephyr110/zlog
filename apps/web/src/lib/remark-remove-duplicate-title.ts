/** 文章页 banner 已经渲染页面大标题，正文里复写同一个 H1 只会和 banner
 *  撞脸；编辑器预览走共享 pipeline（没有页面标题），保留作者原文。 */

type MdNode = {
  type: string
  depth?: number
  value?: string
  children?: MdNode[]
}

type MdRoot = { children: MdNode[] }

function textOf(node: MdNode): string {
  if (typeof node.value === "string") return node.value
  return node.children?.map(textOf).join("") ?? ""
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim()

export function remarkRemoveDuplicateTitle(title: string) {
  const wanted = normalize(title)
  return function attacher() {
    return function transformer(tree: MdRoot) {
      if (!wanted) return
      tree.children = tree.children.filter((node) => {
        if (node.type !== "heading" || node.depth !== 1) return true
        return normalize(textOf(node)) !== wanted
      })
    }
  }
}
