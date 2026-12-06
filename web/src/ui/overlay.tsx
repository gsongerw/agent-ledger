import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as ToastPrimitive from '@radix-ui/react-toast';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { Button } from './controls';

// ------------------------------------------------------------------ Dialog
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content className={`dialog ${wide ? 'dialog--wide' : ''}`} aria-describedby={description ? undefined : undefined}>
          <div className="dialog__header">
            <DialogPrimitive.Title className="dialog__title">{title}</DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="dialog__desc">{description}</DialogPrimitive.Description>
            ) : (
              <DialogPrimitive.Description className="sr-only">{typeof title === 'string' ? title : 'Dialog'}</DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" size="sm" iconOnly className="dialog__close" aria-label="Close" icon={<X />} />
          </DialogPrimitive.Close>
          {children && <div className="dialog__body">{children}</div>}
          {footer && <div className="dialog__footer">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Confirmation for destructive actions. The description must name the object. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  loading,
  danger = true,
  cancelLabel = 'Cancel',
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  danger?: boolean;
  cancelLabel?: string;
  children?: ReactNode;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="dialog-overlay" />
        <AlertDialog.Content className="dialog">
          <div className="dialog__header">
            <AlertDialog.Title className="dialog__title">{title}</AlertDialog.Title>
            <AlertDialog.Description className="dialog__desc">{description}</AlertDialog.Description>
          </div>
          {children && <div className="dialog__body">{children}</div>}
          <div className="dialog__footer" style={children ? undefined : { borderTop: 'none', paddingTop: 16 }}>
            <AlertDialog.Cancel asChild>
              <Button variant="secondary">{cancelLabel}</Button>
            </AlertDialog.Cancel>
            <Button
              variant={danger ? 'danger' : 'primary'}
              loading={loading}
              onClick={(e) => {
                e.preventDefault();
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

// ----------------------------------------------------------------- Tooltip
export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  if (!content) return <>{children}</>;
  return (
    <TooltipPrimitive.Root delayDuration={250}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content className="tooltip" side={side} sideOffset={6} collisionPadding={8}>
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/** Label with a dotted underline that explains a derived metric (and its formula) on hover/focus. */
export function InfoTip({ label, text, formula }: { label: ReactNode; text: ReactNode; formula?: string }) {
  return (
    <Tooltip
      content={
        <>
          {text}
          {formula && <span className="tooltip__formula">{formula}</span>}
        </>
      }
    >
      <span className="info-trigger" tabIndex={0}>
        {label}
      </span>
    </Tooltip>
  );
}

// -------------------------------------------------------------- CalcPopover
/**
 * "How is this calculated?": a click-open panel with the worked numbers behind a figure.
 * The trigger is the text itself (a KPI label or a table value), underlined with dots.
 */
export function CalcPopover({ title, children, triggerLabel, intro }: { title: string; children: ReactNode; triggerLabel: ReactNode; intro?: ReactNode }) {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>
        <button type="button" className="calc-trigger calc-trigger--text" aria-label={`${title}: how is this calculated?`}>
          {triggerLabel}
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content className="calc-pop" side="bottom" align="start" sideOffset={6} collisionPadding={12}>
          <div className="calc-pop__title">How {title.toLowerCase()} is calculated</div>
          {intro && <p className="calc-pop__intro">{intro}</p>}
          {children}
          <PopoverPrimitive.Arrow className="calc-pop__arrow" />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** One line of a worked calculation: label left, number right; `total` draws a rule above. */
export function CalcRow({ label, value, total, sub }: { label: ReactNode; value: ReactNode; total?: boolean; sub?: boolean }) {
  return (
    <div className={`calc-row ${total ? 'calc-row--total' : ''} ${sub ? 'calc-row--sub' : ''}`}>
      <span>{label}</span>
      <span className="tnum">{value}</span>
    </div>
  );
}

// ------------------------------------------------------------------- Toast
interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone: 'success' | 'error' | 'info';
  action?: { label: string; onClick: () => void };
}

const ToastContext = createContext<(t: Omit<ToastItem, 'id'>) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const push = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = nextId.current++;
    setItems((prev) => [...prev.slice(-3), { ...t, id }]);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      <ToastPrimitive.Provider swipeDirection="right" duration={6000}>
        {children}
        {items.map((t) => (
          <ToastPrimitive.Root
            key={t.id}
            className={`toast toast--${t.tone}`}
            duration={t.action ? 8000 : 5000}
            onOpenChange={(open) => {
              if (!open) setItems((prev) => prev.filter((x) => x.id !== t.id));
            }}
          >
            {t.tone === 'success' ? <CheckCircle2 aria-hidden /> : t.tone === 'error' ? <AlertCircle aria-hidden /> : <Info aria-hidden />}
            <div className="toast__body">
              <ToastPrimitive.Title className="toast__title">{t.title}</ToastPrimitive.Title>
              {t.description && <ToastPrimitive.Description className="toast__desc">{t.description}</ToastPrimitive.Description>}
            </div>
            {t.action && (
              <ToastPrimitive.Action altText={t.action.label} asChild>
                <button className="toast__action" onClick={t.action.onClick}>
                  {t.action.label}
                </button>
              </ToastPrimitive.Action>
            )}
            <ToastPrimitive.Close className="toast__close" aria-label="Dismiss">
              <X size={14} />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport className="toast-viewport" />
      </ToastPrimitive.Provider>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  return {
    success: (title: string, opts: { description?: string; action?: ToastItem['action'] } = {}) => push({ title, tone: 'success', ...opts }),
    error: (title: string, description?: string) => push({ title, description, tone: 'error' }),
    info: (title: string, description?: string) => push({ title, description, tone: 'info' }),
  };
}
