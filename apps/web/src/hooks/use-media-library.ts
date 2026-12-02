"use client"

import { useCallback, useEffect, useState } from "react"
import { apiFetch } from "@/lib/api-client"
import { toUtcTimestamp } from "@/lib/date"
import type { MediaFile } from "@/components/admin/media-lightbox"
import { useStaleRequest } from "@/hooks/use-stale-request"
import { useDebouncedValue } from "@/hooks/use-debounced-value"

/** Tag frequency across the whole library — powers the filter chips. */
export interface MediaTagFacet {
  tag: string
  count: number
}

/**
 * Fetch / pagination / filter / search state for the admin media library.
 * Upload and delete stay in the page orchestrator.
 */
export function useMediaLibrary() {
  const [files, setFiles] = useState<MediaFile[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [pageSize, setPageSize] = useState(20)
  const [searchInput, setSearchInput] = useState("")
  // Debounced query — the fetch below keys on this, so typing only hits
  // the API after a pause. Page 1 is only forced when the trimmed query
  // actually changes, so a stale debounce can't override a page/pageSize/
  // date change made within the debounce window.
  const debouncedInput = useDebouncedValue(searchInput, 400)
  // Trimmed query is derived — no effect sync. When it changes, reset to
  // page 1 during render (React’s recommended “adjust state when a prop
  // changes” pattern) so a stale debounce can’t override a page jump.
  const searchQuery = debouncedInput.trim()
  const [prevSearchQuery, setPrevSearchQuery] = useState(searchQuery)
  if (searchQuery !== prevSearchQuery) {
    setPrevSearchQuery(searchQuery)
    setPage(1)
  }
  const [tagFilter, setTagFilterState] = useState<string | null>(null)
  const [tagFacets, setTagFacets] = useState<MediaTagFacet[]>([])
  // API unreachable (static deployment, server error, network) — was
  // previously swallowed silently, leaving an empty library with no
  // explanation and a dead-feeling upload button. Boolean so the fetch
  // callback doesn't depend on `t` (whose identity changes every render
  // and would refetch on each keystroke).
  const [apiError, setApiError] = useState(false)
  // Stale-response guard: rapid page changes only let the newest fetch win.
  const { begin, isCurrent } = useStaleRequest()
  // Refetch indicator (page/filter changes) — distinct from `loading`,
  // which only covers the initial skeleton. `silent` callers (tag saves)
  // skip it so the open lightbox isn't dimmed.
  const [refreshing, setRefreshing] = useState(false)

  const fetchMedia = useCallback(
    async (targetPage: number, options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false
      const seq = begin()
      if (!silent) setRefreshing(true)
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(pageSize),
        })
        const from = toUtcTimestamp(dateFrom, false)
        const to = toUtcTimestamp(dateTo, true)
        if (from) params.set("from", from)
        if (to) params.set("to", to)
        if (searchQuery) params.set("q", searchQuery)
        if (tagFilter) params.set("tag", tagFilter)
        const res = await apiFetch(`/api/upload?${params}`)
        if (res.ok) {
          const data = await res.json()
          if (isCurrent(seq)) {
            setFiles(data.images || [])
            setTotal(data.total ?? 0)
            setTotalPages(data.totalPages ?? 1)
            const facets: MediaTagFacet[] = Array.isArray(data.tagFacets)
              ? data.tagFacets
              : []
            setTagFacets(facets)
            // The last image carrying the active tag was just deleted or
            // retagged — drop the filter instead of leaving a ghost
            // selection over an always-empty list.
            if (tagFilter && !facets.some((f) => f.tag === tagFilter)) {
              setTagFilterState(null)
              setPage(1)
            }
            setApiError(false)
          }
        } else if (isCurrent(seq)) {
          setApiError(true)
        }
      } catch {
        if (isCurrent(seq)) {
          setApiError(true)
        }
      } finally {
        if (isCurrent(seq)) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [dateFrom, dateTo, pageSize, searchQuery, tagFilter, begin, isCurrent]
  )

  useEffect(() => {
    fetchMedia(page) // eslint-disable-line react-hooks/set-state-in-effect
  }, [page, fetchMedia])

  // Filter/page-size changes reset to page 1 — the [page, fetchMedia]
  // effect above refetches on its own (fetchMedia's identity changes with
  // the filter values), so no manual fetch is needed here.
  function updateDateRange(range: { from: string; to: string }) {
    setDateFrom(range.from)
    setDateTo(range.to)
    setPage(1)
  }

  function clearDateFilter() {
    setDateFrom("")
    setDateTo("")
    setPage(1)
  }

  function changePageSize(next: number) {
    setPageSize(next)
    setPage(1)
  }

  function setTagFilter(tag: string | null) {
    setTagFilterState(tag)
    setPage(1)
  }

  /** Patch one row in place after a tag save so the grid/list reflects it
   *  without waiting for the refetch. */
  function updateFileTags(name: string, tags: string[]) {
    setFiles((prev) => prev.map((f) => (f.name === name ? { ...f, tags } : f)))
  }

  return {
    files,
    loading,
    refreshing,
    page,
    setPage,
    total,
    totalPages,
    dateFrom,
    dateTo,
    pageSize,
    searchInput,
    setSearchInput,
    searchQuery,
    tagFilter,
    setTagFilter,
    tagFacets,
    updateFileTags,
    apiError,
    setApiError,
    fetchMedia,
    updateDateRange,
    clearDateFilter,
    changePageSize,
  }
}
