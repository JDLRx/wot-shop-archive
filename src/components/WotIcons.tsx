import type { SVGProps } from "react";

/** Standard World of Tanks garage / Skill4ltu / Tomato.gg nation order */
export const WOT_NATION_ORDER = [
  "germany",
  "ussr",
  "usa",
  "france",
  "uk",
  "china",
  "japan",
  "czech",
  "poland",
  "sweden",
  "italy",
] as const;

/** Standard World of Tanks garage tank class order */
export const WOT_CLASS_ORDER = [
  "lightTank",
  "mediumTank",
  "heavyTank",
  "AT-SPG",
  "SPG",
] as const;

const KNOWN_NATIONS = new Set<string>(WOT_NATION_ORDER);
const KNOWN_CLASSES = new Set<string>(WOT_CLASS_ORDER);

function renderFlagShapes(key: string) {
  switch (key) {
    case "germany":
      return (
        <>
          {/* Official WoT in-game German flag: red field, off-center cross, medallion with Iron Cross */}
          <rect width="24" height="16" fill="#b91c22" />
          <rect x="7.1" y="0" width="4.4" height="16" fill="#e5e7eb" />
          <rect x="0" y="5.8" width="24" height="4.4" fill="#e5e7eb" />
          <rect x="8.1" y="0" width="2.4" height="16" fill="#18191c" />
          <rect x="0" y="6.8" width="24" height="2.4" fill="#18191c" />
          <circle
            cx="9.3"
            cy="8"
            r="4.7"
            fill="#e5e7eb"
            stroke="#18191c"
            strokeWidth="0.9"
          />
          <path
            d="M8.1 4.8L10.5 4.8L10.05 7.25L12.5 6.8L12.5 9.2L10.05 8.75L10.5 11.2L8.1 11.2L8.55 8.75L6.1 9.2L6.1 6.8L8.55 7.25Z"
            fill="#18191c"
          />
        </>
      );
    case "ussr":
      return (
        <>
          <rect width="24" height="16" fill="#c62229" />
          <polygon
            points="7.5,2.6 8.55,5.6 11.7,5.6 9.15,7.45 10.1,10.4 7.5,8.6 4.9,10.4 5.85,7.45 3.3,5.6 6.45,5.6"
            fill="#f5c542"
          />
        </>
      );
    case "usa":
      return (
        <>
          <rect width="24" height="16" fill="#f4f4f6" />
          <rect y="0" width="24" height="2" fill="#c82333" />
          <rect y="4" width="24" height="2" fill="#c82333" />
          <rect y="8" width="24" height="2" fill="#c82333" />
          <rect y="12" width="24" height="2" fill="#c82333" />
          <rect y="14.5" width="24" height="1.5" fill="#c82333" />
          <rect width="11" height="9" fill="#1e3a8a" />
          <circle cx="2.5" cy="2.3" r="0.7" fill="#f4f4f6" />
          <circle cx="5.5" cy="2.3" r="0.7" fill="#f4f4f6" />
          <circle cx="8.5" cy="2.3" r="0.7" fill="#f4f4f6" />
          <circle cx="4" cy="4.5" r="0.7" fill="#f4f4f6" />
          <circle cx="7" cy="4.5" r="0.7" fill="#f4f4f6" />
          <circle cx="2.5" cy="6.7" r="0.7" fill="#f4f4f6" />
          <circle cx="5.5" cy="6.7" r="0.7" fill="#f4f4f6" />
          <circle cx="8.5" cy="6.7" r="0.7" fill="#f4f4f6" />
        </>
      );
    case "france":
      return (
        <>
          <rect width="8" height="16" fill="#1d4ed8" />
          <rect x="8" width="8" height="16" fill="#f4f4f6" />
          <rect x="16" width="8" height="16" fill="#dc2626" />
        </>
      );
    case "uk":
      return (
        <>
          <rect width="24" height="16" fill="#1b3a8a" />
          <path d="M0 0L24 16M24 0L0 16" stroke="#f4f4f6" strokeWidth="3.2" />
          <path d="M0 0L24 16M24 0L0 16" stroke="#d42029" strokeWidth="1.4" />
          <path d="M12 0V16M0 8H24" stroke="#f4f4f6" strokeWidth="4.6" />
          <path d="M12 0V16M0 8H24" stroke="#d42029" strokeWidth="2.5" />
        </>
      );
    case "china":
      return (
        <>
          <rect width="24" height="16" fill="#cf1f25" />
          <polygon
            points="6.2,3 7.05,5.4 9.6,5.4 7.5,6.9 8.3,9.3 6.2,7.8 4.1,9.3 4.9,6.9 2.8,5.4 5.35,5.4"
            fill="#facc15"
          />
          <circle cx="11.4" cy="2.8" r="0.8" fill="#facc15" />
          <circle cx="12.8" cy="4.9" r="0.8" fill="#facc15" />
          <circle cx="12.8" cy="7.5" r="0.8" fill="#facc15" />
          <circle cx="11.2" cy="9.4" r="0.8" fill="#facc15" />
        </>
      );
    case "japan":
      return (
        <>
          <rect width="24" height="16" fill="#f4f4f5" />
          <circle cx="12" cy="8" r="4.4" fill="#bc002d" />
        </>
      );
    case "czech":
      return (
        <>
          <rect width="24" height="8" fill="#f4f4f6" />
          <rect y="8" width="24" height="8" fill="#d7141a" />
          <polygon points="0,0 11.5,8 0,16" fill="#11457e" />
        </>
      );
    case "poland":
      return (
        <>
          <rect width="24" height="8" fill="#f4f4f6" />
          <rect y="8" width="24" height="8" fill="#dc143c" />
        </>
      );
    case "sweden":
      return (
        <>
          <rect width="24" height="16" fill="#006aa7" />
          <rect x="7" width="3.2" height="16" fill="#fecc00" />
          <rect y="6.4" width="24" height="3.2" fill="#fecc00" />
        </>
      );
    case "italy":
      return (
        <>
          <rect width="8" height="16" fill="#009246" />
          <rect x="8" width="8" height="16" fill="#f4f4f6" />
          <rect x="16" width="8" height="16" fill="#ce2b37" />
        </>
      );
    default:
      return <rect width="24" height="16" fill="#6b7280" />;
  }
}

function renderClassShapes(type: string) {
  switch (type) {
    case "lightTank":
      return (
        <polygon points="10,2.8 17.2,10 10,17.2 2.8,10" fill="currentColor" />
      );
    case "mediumTank":
      return (
        <>
          <polygon points="10,2.5 13.4,5.9 5.9,13.4 2.5,10" fill="currentColor" />
          <polygon points="14.1,6.6 17.5,10 10,17.5 6.6,14.1" fill="currentColor" />
        </>
      );
    case "heavyTank":
      return (
        <>
          <polygon points="10,2.4 12.1,4.5 4.5,12.1 2.4,10" fill="currentColor" />
          <polygon
            points="13.05,5.45 14.55,6.95 6.95,14.55 5.45,13.05"
            fill="currentColor"
          />
          <polygon points="15.5,7.9 17.6,10 10,17.6 7.9,15.5" fill="currentColor" />
        </>
      );
    case "AT-SPG":
      return (
        <polygon points="3.2,4.4 16.8,4.4 10,16.6" fill="currentColor" />
      );
    case "SPG":
      return (
        <rect x="4.5" y="4.5" width="11" height="11" rx="1" fill="currentColor" />
      );
    default:
      return null;
  }
}

/**
 * Shared hidden SVG symbol sprite rendered once per page so table rows
 * reference flags and class icons via `<use href="#..." />` instead of
 * duplicating thousands of SVG nodes into the HTML payload.
 */
export function WotIconSprite() {
  return (
    <svg
      aria-hidden="true"
      className="hidden"
      width="0"
      height="0"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        {WOT_NATION_ORDER.map((nation) => (
          <symbol key={nation} id={`wot-flag-${nation}`} viewBox="0 0 24 16">
            {renderFlagShapes(nation)}
          </symbol>
        ))}
        {WOT_CLASS_ORDER.map((type) => (
          <symbol key={type} id={`wot-class-${type}`} viewBox="0 0 20 20">
            {renderClassShapes(type)}
          </symbol>
        ))}
      </defs>
    </svg>
  );
}

/**
 * Crisp SVG flag for all 11 World of Tanks nations.
 * Pass `useSprite` inside lists/tables where `<WotIconSprite />` is mounted.
 */
export function NationFlag({
  nation,
  useSprite = false,
  className = "h-[15px] w-[22px]",
}: {
  nation: string;
  useSprite?: boolean;
  className?: string;
}) {
  const key = nation.toLowerCase();

  return (
    <svg
      viewBox="0 0 24 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 rounded-[2px] ring-1 ring-black/15 dark:ring-white/15 ${className}`}
    >
      {useSprite && KNOWN_NATIONS.has(key) ? (
        <use href={`#wot-flag-${key}`} />
      ) : (
        renderFlagShapes(key)
      )}
    </svg>
  );
}

/**
 * Official World of Tanks geometric tank class icons.
 * Pass `useSprite` inside lists/tables where `<WotIconSprite />` is mounted.
 */
export function TankClassIcon({
  type,
  useSprite = false,
  className = "h-4 w-4",
  ...props
}: { type: string; useSprite?: boolean } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {useSprite && KNOWN_CLASSES.has(type) ? (
        <use href={`#wot-class-${type}`} />
      ) : (
        renderClassShapes(type)
      )}
    </svg>
  );
}
