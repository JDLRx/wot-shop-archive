/** Only permit a specific Vercel public Blob store, never arbitrary origins. */
export function getPublicTankImageOrigin(): string | null {
  const origin = process.env.TANK_IMAGE_PUBLIC_ORIGIN?.trim();
  return origin && /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/.test(origin)
    ? origin
    : null;
}

export function getPublicTankImageHash(url: string): string | null {
  const origin = getPublicTankImageOrigin();
  if (!origin || !url.startsWith(`${origin}/tank-images/files/`)) return null;
  return /^([a-f0-9]{64})\.png$/.exec(url.slice(`${origin}/tank-images/files/`.length))?.[1] ?? null;
}
