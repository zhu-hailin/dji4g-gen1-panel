import type { CSSProperties } from "react";
import { ALI_ICON_NAMES, ALI_ICON_PATHS, ALI_NAMES } from "./aliIcons";

/** Semantic aliases backed by selected Alibaba iconfont outlines. No runtime network access. */
export type IconName = keyof typeof ALI_NAMES;

export interface IconProps {
  name: IconName;
  /** Rendered width and height in px; default 16. */
  size?: number;
  className?: string;
  strokeWidth?: number;
}

const ROTATED = new Set(["next", "down", "incoming", "outgoing"]);

export function Icon({ name, size = 16, className, strokeWidth }: IconProps) {
  void strokeWidth;
  const id = String(ALI_NAMES[name as keyof typeof ALI_NAMES] ?? ALI_NAMES.warning);
  const paths = ALI_ICON_PATHS[id] ?? ALI_ICON_PATHS["12579578"];
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 1024 1024"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      data-iconfont-id={id}
      data-icon-name={ALI_ICON_NAMES[id]}
      style={{
        display: "inline-flex", flex: "none", alignItems: "center", justifyContent: "center",
        verticalAlign: "middle", overflow: "hidden", transform: ROTATED.has(name) ? "rotate(-90deg)" : undefined,
      } as CSSProperties}
    >
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

export { Icon as IconAlert, Icon as IconCheck };
