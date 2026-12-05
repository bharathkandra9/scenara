import { Tooltip as T } from "radix-ui";
import type { ReactElement, ReactNode } from "react";
import { Kbd } from "./Kbd";

export const TooltipProvider = T.Provider;

export interface TipProps {
  label: ReactNode;
  /** A keyboard shortcut shown beside the label, such as ["⌘", "\\"]. */
  keys?: string[];
  side?: "top" | "right" | "bottom" | "left";
  children: ReactElement;
}

/** A short label shown on hover and keyboard focus. */
export function Tip({ label, keys, side = "bottom", children }: TipProps) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content className="tooltip" side={side} sideOffset={6} collisionPadding={8}>
          {label}
          {keys && <Kbd keys={keys} />}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
