"use client";

import type { ImgHTMLAttributes } from "react";
import { getTankImagePath } from "@/lib/normalize";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string;
  tankId: number;
};

/** Fall back to the app-served image route if an external static CDN image fails. */
export function TankImage({ tankId, src, ...props }: Props) {
  const isExternalStaticImage = /^https?:\/\/[^/]+\/tank-images\/files\/[a-f0-9]{64}\.png$/.test(src);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      src={getTankImagePath(src)}
      onError={isExternalStaticImage ? (event) => {
        const fallback = `/api/tank-images/${tankId}.png`;
        if (event.currentTarget.getAttribute("src") !== fallback) {
          event.currentTarget.src = fallback;
        }
      } : undefined}
    />
  );
}
