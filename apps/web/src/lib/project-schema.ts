import { z } from "zod"
import { optionalHttpUrl, optionalImageUrl } from "@/lib/url-validation"

export const projectCreateSchema = z.object({
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(200).optional(),
  repoUrl: optionalHttpUrl.optional(),
  demoUrl: optionalHttpUrl.optional(),
  cover: optionalImageUrl.optional(),
  tags: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
  visible: z.boolean().optional(),
})

export const projectUpdateSchema = projectCreateSchema.partial()
