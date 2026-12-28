/** 摘要日期按东八区自然日切分（cron 14:45 UTC = 22:45 上海时间，离换日留足余量）。 */
export function shanghaiDateString(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}
