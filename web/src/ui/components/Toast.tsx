import { Toast as T } from "radix-ui";
import { CircleCheck, Info, CircleExclamationPoint, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { IconButton } from "./Button";

export type ToastTone = "success" | "error" | "info";

interface ToastMessage {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
}

export interface Toaster {
  show(tone: ToastTone, title: string, description?: string): void;
  success(title: string, description?: string): void;
  error(title: string, description?: string): void;
}

const ToastContext = createContext<Toaster | null>(null);

/** Short confirmations and failures, announced to screen readers. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const show = useCallback((tone: ToastTone, title: string, description?: string) => {
    setToasts((all) => [...all.slice(-3), { id: Date.now() + Math.random(), tone, title, ...(description ? { description } : {}) }]);
  }, []);
  const toaster = useMemo<Toaster>(() => ({
    show,
    success: (title, description) => show("success", title, description),
    error: (title, description) => show("error", title, description),
  }), [show]);
  const remove = (id: number) => setToasts((all) => all.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={toaster}>
      <T.Provider swipeDirection="right" duration={5000}>
        {children}
        {toasts.map((t) => {
          const Icon = t.tone === "success" ? CircleCheck : t.tone === "error" ? CircleExclamationPoint : Info;
          return (
            <T.Root key={t.id} className="toast" type={t.tone === "error" ? "foreground" : "background"}
              duration={t.tone === "error" ? 8000 : 4000} onOpenChange={(open) => !open && remove(t.id)}>
              <Icon size={17} className={`toast-icon ${t.tone}`} aria-hidden />
              <div className="toast-body">
                <T.Title className="toast-title">{t.title}</T.Title>
                {t.description && <T.Description className="toast-description">{t.description}</T.Description>}
              </div>
              <T.Close asChild>
                <IconButton icon={X} label="Dismiss" size="sm" className="toast-close" noTooltip />
              </T.Close>
            </T.Root>
          );
        })}
        <T.Viewport className="toast-viewport" />
      </T.Provider>
    </ToastContext.Provider>
  );
}

export function useToast(): Toaster {
  const toaster = useContext(ToastContext);
  if (!toaster) throw new Error("useToast needs a ToastProvider");
  return toaster;
}
