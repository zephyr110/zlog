// about — zh/en translation dictionary (split by domain)

import type { LocaleMessages } from "./locale-messages"

const zh = {

title: "关于",
description: "关于这个博客及其作者的故事。",
aboutMe: "关于我",
aboutMeContent:
  "你好，我是 Zephyr110——一名前端 / 全栈开发者。日常写代码、也写关于代码的文章：前端工程、Node 与数据库、AI / LLM 应用都是我常琢磨的方向。这个博客是我把思考沉淀下来的地方：记录踩过的坑、梳理技术方案，也聊聊做产品时的取舍。",
aboutMeContent2:
  "除了写作，这个网站本身也是我的长期项目——从 Web 端到 Electron 桌面客户端都在持续打磨。如果你对这里的内容感兴趣，或者想聊技术与产品，欢迎随时联系我。",
techStack: "技术栈",
techStackDesc: "这个博客使用现代工具构建，旨在快速且易于维护。",
contact: "联系方式",
contactDesc:
  "有问题、建议或只是想打个招呼？随时联系。我始终欢迎有趣的对话和合作。",
github: "GitHub",
twitter: "X (Twitter)",
rendered: "App Router + Turbopack 驱动的全栈 React 框架",
components: "构建在 Base UI 之上的可访问组件",
styling: "实用优先的响应式样式",
content: "通过 Markdown + JSX 编写丰富内容",
database: "Serverless Postgres 数据库",
hosting: "全球边缘网络部署",
    
} as const

const en = {

title: "About",
description:
  "The story behind this blog and the technology that powers it.",
aboutMe: "About Me",
aboutMeContent:
  "Hi, I'm Zephyr110 — a frontend and full-stack developer. I spend my days writing code and, when I can, writing about it too: frontend engineering, Node and databases, and AI/LLM applications are the themes I keep circling back to. This blog is where I collect those thoughts — lessons from bugs I've hit, design write-ups, and notes on the trade-offs behind building products.",
aboutMeContent2:
  "Beyond the writing, the site itself is a long-running project of mine — the web app and its Electron desktop client are both under constant refinement. If something here resonates with you, or you'd like to talk shop, feel free to reach out.",
techStack: "Tech Stack",
techStackDesc:
  "This blog is built with modern tools, designed to be fast and maintainable.",
contact: "Contact",
contactDesc:
  "Have a question, suggestion, or just want to say hi? Feel free to reach out. I'm always open to interesting conversations and collaborations.",
github: "GitHub",
twitter: "X (Twitter)",
rendered: "Full-stack React framework with App Router + Turbopack",
components: "Accessible components built on Base UI",
styling: "Utility-first responsive styling",
content: "Rich content with Markdown + JSX",
database: "Serverless Postgres database",
hosting: "Global edge network deployment",
    
} as const satisfies LocaleMessages<typeof zh>

export const about = { zh, en }
