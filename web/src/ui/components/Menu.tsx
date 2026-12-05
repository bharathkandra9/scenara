import { DropdownMenu as M } from "radix-ui";
import type { LucideIcon } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { Kbd } from "./Kbd";

export interface MenuProps {
  trigger: ReactElement;
  children: ReactNode;
  align?: "start" | "center" | "end";
  side?: "top" | "right" | "bottom" | "left";
  label?: string;
}

/** A dropdown menu opened by trigger. Keyboard and screen-reader support come from Radix. */
export function Menu({ trigger, children, align = "end", side = "bottom", label }: MenuProps) {
  return (
    <M.Root>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content className="menu" align={align} side={side} sideOffset={6} collisionPadding={8} {...(label ? { "aria-label": label } : {})}>
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export interface MenuItemProps {
  icon?: LucideIcon;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  keys?: string[];
  children: ReactNode;
}

export function MenuItem({ icon: Icon, onSelect, danger, disabled, keys, children }: MenuItemProps) {
  return (
    <M.Item className={danger ? "menu-item danger" : "menu-item"} onSelect={onSelect} {...(disabled ? { disabled } : {})}>
      {Icon && <Icon size={15} aria-hidden />}
      {children}
      {keys && <Kbd keys={keys} />}
    </M.Item>
  );
}

export function MenuSeparator() {
  return <M.Separator className="menu-separator" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <M.Label className="menu-label">{children}</M.Label>;
}

export interface MenuRadioProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: LucideIcon }[];
}

export function MenuRadio<T extends string>({ value, onChange, options }: MenuRadioProps<T>) {
  return (
    <M.RadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
      {options.map(({ value: v, label, icon: Icon }) => (
        <M.RadioItem key={v} value={v} className="menu-item">
          {Icon && <Icon size={15} aria-hidden />}
          {label}
          <M.ItemIndicator style={{ marginLeft: "auto", display: "inline-flex" }}>
            <span className="dot" style={{ color: "var(--accent)" }} />
          </M.ItemIndicator>
        </M.RadioItem>
      ))}
    </M.RadioGroup>
  );
}
