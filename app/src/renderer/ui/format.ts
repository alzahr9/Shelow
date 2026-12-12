/**
 * Small locale-stable formatters. Dates are pinned to en-US so the UI reads the
 * same on every machine, matching how meeting notes are usually shared.
 */
const dayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric', month: 'short' })
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

export function formatDay(timestamp: number): string {
  return dayFormat.format(new Date(timestamp))
}

export function formatTime(timestamp: number): string {
  return timeFormat.format(new Date(timestamp))
}

export function formatDateTime(timestamp: number): string {
  return `${formatDay(timestamp)} · ${formatTime(timestamp)}`
}

/** `mm:ss` for transcript offsets. */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Human duration for meeting length, e.g. `1h 04m`. */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0 ? `${hours}h ${String(minutes).padStart(2, '0')}m` : `${minutes}m`
}
