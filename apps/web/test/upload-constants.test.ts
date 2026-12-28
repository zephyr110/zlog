import { describe, expect, it } from "vitest"
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_ACCEPT,
} from "@/lib/upload-constants"

describe("upload constants", () => {
  it("keeps the 5MB cap", () => {
    expect(MAX_UPLOAD_BYTES).toBe(5 * 1024 * 1024)
  })

  it("accepts exactly the server's ALLOWED_TYPES", () => {
    expect(UPLOAD_ACCEPT.split(",").sort()).toEqual(
      ["image/gif", "image/jpeg", "image/png", "image/svg+xml", "image/webp"].sort()
    )
  })
})
