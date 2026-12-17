import type { SVGProps } from "react";

/**
 * WoTAlerts brand mark ("WoT Turret Signal"):
 * Armored WOT lettering topped with a tank turret, barrel, and emerald alert waves.
 */
export function BrandLogo({
  className,
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Broadcast signal waves */}
      <path
        d="M23 17.5C25.5 14.2 29.8 12.8 34 13.8"
        className="stroke-emerald-600 dark:stroke-emerald-400"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M18.5 12.5C22.8 7.5 30 5.8 37.2 7.8"
        className="stroke-emerald-600/65 dark:stroke-emerald-400/65"
        strokeWidth="3.2"
        strokeLinecap="round"
      />

      {/* Turret + barrel + hull divider */}
      <path d="M20 29L24 21.5H36L39.5 29H20Z" fill="currentColor" />
      <line
        x1="37"
        y1="25"
        x2="55"
        y2="25"
        stroke="currentColor"
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      <rect x="8" y="31.5" width="48" height="3.2" rx="1.6" fill="currentColor" />

      {/* Geometric armored WOT base */}
      <path
        d="M8.5 39.5L12 53.5L16 44.5L20 53.5L23.5 39.5"
        stroke="currentColor"
        strokeWidth="3.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="28.5"
        y="39.5"
        width="10.5"
        height="14"
        rx="4.2"
        stroke="currentColor"
        strokeWidth="3.3"
      />
      <path
        d="M44.5 39.5H56M50.25 39.5V53.5"
        stroke="currentColor"
        strokeWidth="3.3"
        strokeLinecap="round"
      />
    </svg>
  );
}
