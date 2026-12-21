/**
 * Strip subscriber email addresses and hex tokens from provider error messages
 * so PII and secrets never leak into server or workflow logs.
 */
export function sanitizeNotificationError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/[^\s<>@]+@[^\s<>@]+/g, "[redacted-email]")
    .replace(/\b[a-f0-9]{24,}\b/gi, "[redacted-token]")
    .slice(0, 240);
}
