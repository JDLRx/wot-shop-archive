/**
 * Return the configured public static origin for tank images (e.g. https://images.example.com).
 * Only permits clean https:// origins (plus http://localhost / http://127.0.0.1 outside production).
 */
export function getPublicTankImageOrigin(): string | null {
  const raw = process.env.TANK_IMAGE_PUBLIC_ORIGIN?.trim().replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    if (parsed.protocol === "https:") {
      return parsed.origin;
    }
    if (
      parsed.protocol === "http:" &&
      process.env.NODE_ENV !== "production" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function getPublicTankImageHash(url: string): string | null {
  const origin = getPublicTankImageOrigin();
  if (!origin || !url.startsWith(`${origin}/tank-images/files/`)) return null;
  return (
    /^([a-f0-9]{64})\.png$/.exec(
      url.slice(`${origin}/tank-images/files/`.length)
    )?.[1] ?? null
  );
}
