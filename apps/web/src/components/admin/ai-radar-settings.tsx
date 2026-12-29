"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { HeaderActions } from "@/components/admin/header-actions"
import { apiFetch } from "@/lib/api-client"
import { useT } from "@/components/layout/trans"
import { useSiteConfig } from "@/components/layout/site-config-provider"
import { toast } from "sonner"

type LlmProvider = "anthropic" | "openai-compatible"
type RunStatus = "" | "ok" | "skipped" | "failed"

type RadarConfigView = {
  llmProvider: LlmProvider
  llmModel: string
  llmBaseUrl: string
  apiKeySet: boolean
  lastRunAt: string
  lastRunStatus: RunStatus
  lastRunMessage: string
  /** null = 非 Vercel 部署（本地无 cron，不提示）。 */
  cronConfigured: boolean | null
}

type RunResult = {
  status: Exclude<RunStatus, "">
  message: string
  lastRunAt?: string
}

function formatRunTime(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
}

/** 咨讯模块：展示开关 + LLM 配置 + 最近一次运行结果。 */
export function AiRadarSettings({ active }: { active: boolean }) {
  const { t } = useT()
  const site = useSiteConfig()

  const [config, setConfig] = useState<RadarConfigView | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [provider, setProvider] = useState<LlmProvider>("anthropic")
  const [model, setModel] = useState("")
  const [baseUrl, setBaseUrl] = useState("")
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [running, setRunning] = useState(false)
  const [togglingEnabled, setTogglingEnabled] = useState(false)
  const loadedRef = useRef(false)
  const loadingRef = useRef(false)

  const loadConfig = useCallback(async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    try {
      const res = await apiFetch("/api/admin/ai")
      if (!res.ok) throw new Error("load failed")
      const data = await res.json()
      const c = data.config as RadarConfigView
      loadedRef.current = true
      setConfig(c)
      setProvider(c.llmProvider)
      setModel(c.llmModel)
      setBaseUrl(c.llmBaseUrl)
      setApiKeyInput("")
      setLoadError(false)
    } catch {
      setLoadError(true)
    } finally {
      loadingRef.current = false
    }
  }, [])

  useEffect(() => {
    // keepMounted：非激活页签不该发请求。
    if (!active || loadedRef.current) return
    void loadConfig()
  }, [active, loadConfig])

  /** 总开关：乐观更新 + 失败回滚（同项目页开关）。 */
  async function handleToggleEnabled(next: boolean) {
    const prev = site.aiEnabled
    setTogglingEnabled(true)
    site.setSiteConfig((p) => ({ ...p, aiEnabled: next }))
    try {
      const res = await apiFetch("/api/site-settings", {
        method: "PUT",
        body: JSON.stringify({ aiEnabled: next }),
      })
      if (!res.ok) throw new Error("save failed")
      toast.success(t("admin.projectSaved") as string)
    } catch {
      site.setSiteConfig((p) => ({ ...p, aiEnabled: prev }))
      toast.error(t("admin.networkError") as string)
    } finally {
      setTogglingEnabled(false)
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (saving || clearing) return
    setSaving(true)
    try {
      const payload: Record<string, string> = {
        llmProvider: provider,
        llmModel: model.trim(),
        llmBaseUrl: baseUrl.trim(),
      }
      // 空输入 = 保留已存 Key（接口只写）。
      if (apiKeyInput.trim()) payload.llmApiKey = apiKeyInput.trim()
      const res = await apiFetch("/api/admin/ai", {
        method: "PUT",
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(
          (data as { error?: string }).error || (t("admin.networkError") as string)
        )
        return
      }
      const c = (data as { config: RadarConfigView }).config
      setConfig(c)
      setProvider(c.llmProvider)
      setModel(c.llmModel)
      setBaseUrl(c.llmBaseUrl)
      setApiKeyInput("")
      toast.success(t("admin.aiLlmSaved") as string)
    } catch {
      toast.error(t("admin.networkError") as string)
    } finally {
      setSaving(false)
    }
  }

  async function handleClearKey() {
    if (clearing || saving) return
    setClearing(true)
    try {
      const res = await apiFetch("/api/admin/ai", {
        method: "PUT",
        body: JSON.stringify({ clearApiKey: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(
          (data as { error?: string }).error || (t("admin.networkError") as string)
        )
        return
      }
      setConfig((data as { config: RadarConfigView }).config)
      setApiKeyInput("")
      toast.success(t("admin.aiLlmKeyCleared") as string)
    } catch {
      toast.error(t("admin.networkError") as string)
    } finally {
      setClearing(false)
    }
  }

  async function handleRun() {
    if (running) return
    setRunning(true)
    try {
      // 服务端 maxDuration 60s（抓源 20s + LLM 25s + 写库），客户端留 10s 余量取结果。
      const res = await apiFetch("/api/admin/ai/run", {
        method: "POST",
        timeout: 70_000,
      })
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean
        result?: RunResult
      } | null
      if (!res.ok || !data?.result) {
        toast.error(t("admin.aiRadarRunFailed") as string)
        return
      }
      const { result } = data
      if (result.status === "failed") {
        toast.error(result.message || (t("admin.aiRadarRunFailed") as string))
      } else {
        toast.success(result.message || (t("admin.aiRadarRunDone") as string))
      }
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              lastRunAt: result.lastRunAt || new Date().toISOString(),
              lastRunStatus: result.status,
              lastRunMessage: result.message,
            }
          : prev
      )
    } catch {
      toast.error(t("admin.networkError") as string)
    } finally {
      setRunning(false)
    }
  }

  const dirty =
    config !== null &&
    (provider !== config.llmProvider ||
      model.trim() !== config.llmModel ||
      baseUrl.trim() !== config.llmBaseUrl ||
      apiKeyInput.trim() !== "")

  const statusLabel =
    config?.lastRunStatus === "ok"
      ? (t("admin.aiRunStatusOk") as string)
      : config?.lastRunStatus === "skipped"
        ? (t("admin.aiRunStatusSkipped") as string)
        : config?.lastRunStatus === "failed"
          ? (t("admin.aiRunStatusFailed") as string)
          : ""

  return (
    <div className="flex flex-1 flex-col gap-6">
      {active && (
        <HeaderActions>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="icon"
                  aria-label={
                    running
                      ? (t("admin.aiRadarRunning") as string)
                      : (t("admin.aiRadarRunNow") as string)
                  }
                  onClick={() => void handleRun()}
                  disabled={running}
                >
                  {running ? <Spinner size="sm" /> : <Sparkles size={16} />}
                </Button>
              }
            />
            <TooltipContent>
              {running
                ? (t("admin.aiRadarRunning") as string)
                : (t("admin.aiRadarRunNow") as string)}
            </TooltipContent>
          </Tooltip>
        </HeaderActions>
      )}

      {config?.cronConfigured === false && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {t("admin.aiCronNotConfigured") as string}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t("admin.aiRadarPage") as string}</CardTitle>
          <CardDescription>{t("admin.aiRadarPageDesc") as string}</CardDescription>
        </CardHeader>
        <CardContent className="flex items-start justify-between gap-6">
          <div className="space-y-1">
            <Label
              htmlFor="module-ai-enabled"
              className="text-sm font-medium"
            >
              {t("admin.aiRadarEnabled") as string}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t("admin.aiRadarEnabledHint") as string}
            </p>
          </div>
          <Switch
            id="module-ai-enabled"
            checked={site.aiEnabled}
            disabled={togglingEnabled}
            onCheckedChange={handleToggleEnabled}
            aria-label={t("admin.aiRadarEnabled") as string}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("admin.aiLlmTitle") as string}</CardTitle>
          <CardDescription>{t("admin.aiLlmDesc") as string}</CardDescription>
        </CardHeader>
        <CardContent>
          {loadError ? (
            <div className="flex flex-col items-start gap-4">
              <p className="text-sm text-muted-foreground">
                {t("admin.aiLlmLoadFailed") as string}
              </p>
              <Button variant="outline" onClick={() => void loadConfig()}>
                {t("admin.retry") as string}
              </Button>
            </div>
          ) : config === null ? (
            <div className="flex min-h-40 items-center justify-center">
              <Spinner size="md" />
            </div>
          ) : (
            <form onSubmit={handleSave} className="flex max-w-xl flex-col gap-4">
              <div className="space-y-2">
                <Label htmlFor="ai-llm-provider">
                  {t("admin.aiLlmProvider") as string}
                </Label>
                <Select
                  value={provider}
                  onValueChange={(v) => setProvider(v as LlmProvider)}
                >
                  <SelectTrigger id="ai-llm-provider" className="w-full">
                    <SelectValue>
                      {provider === "anthropic"
                        ? "Anthropic"
                        : (t("admin.aiLlmProviderOpenai") as string)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="anthropic">Anthropic</SelectItem>
                    <SelectItem value="openai-compatible">
                      {t("admin.aiLlmProviderOpenai") as string}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t("admin.aiLlmProviderHint") as string}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-llm-key">
                  {t("admin.aiLlmApiKey") as string}
                </Label>
                <Input
                  id="ai-llm-key"
                  type="password"
                  autoComplete="off"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={
                    config.apiKeySet
                      ? (t("admin.aiLlmApiKeySetPlaceholder") as string)
                      : (t("admin.aiLlmApiKeyPlaceholder") as string)
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {config.apiKeySet
                    ? (t("admin.aiLlmApiKeySetHint") as string)
                    : (t("admin.aiLlmApiKeyHint") as string)}
                </p>
                {config.apiKeySet && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleClearKey()}
                    disabled={clearing || saving}
                  >
                    {t("admin.aiLlmClearKey") as string}
                  </Button>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-llm-model">
                  {t("admin.aiLlmModel") as string}
                </Label>
                <Input
                  id="ai-llm-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  maxLength={120}
                  placeholder={
                    provider === "anthropic"
                      ? "claude-haiku-4-5-20251001"
                      : "gpt-4o-mini"
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {t("admin.aiLlmModelHint") as string}
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-llm-base-url">
                  {t("admin.aiLlmBaseUrl") as string}
                </Label>
                <Input
                  id="ai-llm-base-url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  maxLength={300}
                  placeholder={
                    provider === "anthropic"
                      ? "https://api.anthropic.com"
                      : "https://api.openai.com/v1"
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {t("admin.aiLlmBaseUrlHint") as string}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={saving || clearing || !dirty}>
                  {saving
                    ? (t("admin.saving") as string)
                    : (t("admin.aiLlmSave") as string)}
                </Button>
                <p className="text-xs text-muted-foreground">
                  {t("admin.aiRadarRunHint") as string}
                </p>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("admin.aiLastRunTitle") as string}</CardTitle>
        </CardHeader>
        <CardContent>
          {config?.lastRunAt ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    config.lastRunStatus === "failed"
                      ? "destructive"
                      : config.lastRunStatus === "ok"
                        ? "secondary"
                        : "outline"
                  }
                >
                  {statusLabel}
                </Badge>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {formatRunTime(config.lastRunAt)}
                </span>
              </div>
              {config.lastRunMessage && (
                <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                  {config.lastRunMessage}
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("admin.aiLastRunEmpty") as string}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
