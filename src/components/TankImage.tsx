"use client";

import type { ImgHTMLAttributes } from "react";
import { getTankImagePath } from "@/lib/normalize";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string;
  tankId: number;
};

/** Use the existing private-backed image route if a public mirror file fails. */
export function TankImage({ tankId, src, ...props }: Props) {
  const isPublicMirror = /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/tank-images\/files\/[a-f0-9]{64}\.png$/.test(src);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      src={getTankImagePath(src)}
      onError={isPublicMirror ? (event) => {
        const fallback = `/api/tank-images/${tankId}.png`;
        if (event.currentTarget.getAttribute("src") !== fallback) {
          event.currentTarget.src = fallback;
        }
      } : undefined}
    />
  );
}
