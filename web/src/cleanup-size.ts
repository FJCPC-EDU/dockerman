const BYTES_PER_MIB = 1024 ** 2
const BYTES_PER_GIB = 1024 ** 3

/** Format cleanup-page byte values using the API display contract. */
export function fmtCleanupBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '未知'
  if (bytes < BYTES_PER_MIB) return '1 MB'
  if (bytes <= BYTES_PER_GIB) return `${(bytes / BYTES_PER_MIB).toFixed(2)} MB`
  return `${(bytes / BYTES_PER_GIB).toFixed(2)} GB`
}

/** Normalize legacy backend byte strings in cleanup logs to the same display contract. */
export function fmtCleanupLog(log: string): string {
  return log
    .replace(/约 (\d+(?:\.\d+)?) MB ≈ (\d+(?:\.\d+)?) GB/g, (_match, mbValue: string, gbValue: string) => {
      const mb = Number(mbValue)
      if (mb < 1) return '1 MB'
      return mb <= 1024 ? `${mb.toFixed(2)} MB` : `${Number(gbValue).toFixed(2)} GB`
    })
    .replace(/\b0 MB\b/g, '1 MB')
}
