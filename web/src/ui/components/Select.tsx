import { Select as S } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  /** The accessible name. */
  label: string;
  size?: "md" | "lg";
  variant?: "default" | "bare";
  disabled?: boolean;
}

export function Select<T extends string>({ value, onChange, options, label, size = "md", variant = "default", disabled }: SelectProps<T>) {
  const classes = ["select-trigger", size === "lg" && "select-trigger-lg", variant === "bare" && "select-trigger-bare"].filter(Boolean).join(" ");
  return (
    <S.Root value={value} onValueChange={(v) => onChange(v as T)} {...(disabled ? { disabled } : {})}>
      <S.Trigger className={classes} aria-label={label}>
        <S.Value />
        <S.Icon><ChevronDown size={14} aria-hidden /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content className="select-content" position="popper" sideOffset={6} collisionPadding={8}>
          <S.Viewport>
            {options.map((o) => (
              <S.Item key={o.value} value={o.value} className="select-item" {...(o.disabled ? { disabled: true } : {})}>
                <S.ItemIndicator className="select-item-indicator"><Check size={14} aria-hidden /></S.ItemIndicator>
                <S.ItemText>{o.label}</S.ItemText>
                {o.description && <span className="select-item-description">{o.description}</span>}
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
