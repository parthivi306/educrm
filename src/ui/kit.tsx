import { CheckCircle, CircleNotch, Info, WarningCircle, X } from '@phosphor-icons/react';
import { Component, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

export const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

// ── Buttons ───────────────────────────────────────────────────────────────────

type Kind = 'primary' | 'plain' | 'quiet' | 'danger' | 'due';
const KIND: Record<Kind, string> = {
  primary: 'bg-leaf text-white hover:bg-leaf-dark disabled:bg-edge disabled:text-soft',
  plain: 'bg-white text-ink border border-edge hover:border-leaf hover:text-leaf disabled:text-faint disabled:border-line disabled:bg-well',
  quiet: 'text-leaf hover:bg-leaf-tint disabled:text-faint disabled:bg-transparent',
  danger: 'bg-stop text-white hover:bg-[#8a1a14] disabled:bg-edge disabled:text-soft',
  due: 'bg-marigold text-ink hover:bg-[#e7a62b] disabled:bg-edge disabled:text-soft',
};
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: Kind;
  size?: 'sm' | 'md' | 'lg';
  busy?: boolean;
  icon?: ReactNode;
}
export function Button({ kind = 'plain', size = 'md', busy = false, icon, children, className, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-[560] whitespace-nowrap transition-colors duration-100',
        size === 'sm' ? 'min-h-8 px-2.5 text-sm' : size === 'lg' ? 'min-h-12 px-5 text-lg' : 'min-h-[38px] px-3.5',
        KIND[kind],
        className,
      )}
      {...rest}
    >
      {busy ? <CircleNotch size={16} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}
export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-md text-soft transition-colors hover:bg-well hover:text-ink disabled:opacity-40', className)} {...rest}>
      {children}
    </button>
  );
}

// ── Small marks ───────────────────────────────────────────────────────────────

export type Tone = 'plain' | 'good' | 'due' | 'stop' | 'dashed';
const TONE: Record<Tone, string> = {
  plain: 'bg-well text-soft',
  good: 'bg-leaf-tint text-leaf-dark',
  due: 'bg-due-tint text-due',
  stop: 'bg-stop-tint text-stop',
  dashed: 'border border-dashed border-edge text-soft',
};
export function Tag({ tone = 'plain', icon, children, className }: { tone?: Tone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-sm px-1.5 py-px text-xs font-[540] whitespace-nowrap', TONE[tone], className)}>{icon}{children}</span>;
}

/** Initials on a quiet square. The colour carries no meaning, so it never competes with a status. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')).toUpperCase();
}
/** `off` is for somebody who can't sign in or isn't here: grey and not faded, so the letters stay readable. */
export function Monogram({ name, size = 36, off, className }: { name: string; size?: number; off?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cx('inline-flex shrink-0 items-center justify-center rounded-md font-[600]', off ? 'bg-well text-faint' : 'bg-leaf-tint text-leaf-dark', className)} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  );
}

export function Notice({ tone = 'plain', title, children, action }: { tone?: 'plain' | 'good' | 'due' | 'stop'; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const look = { plain: 'bg-well border-line', good: 'bg-leaf-wash border-leaf-line', due: 'bg-due-tint border-due-line', stop: 'bg-stop-tint border-stop-line' }[tone];
  const Icon = tone === 'good' ? CheckCircle : tone === 'plain' ? Info : WarningCircle;
  return (
    <div className={cx('flex gap-2.5 rounded-md border px-3 py-2.5 text-sm', look)}>
      <Icon size={18} weight="fill" className={cx('mt-px shrink-0', { plain: 'text-soft', good: 'text-leaf', due: 'text-due', stop: 'text-stop' }[tone])} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          {title && <div className="font-[600]">{title}</div>}
          {children && <div className="text-ink/85">{children}</div>}
        </div>
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-1.5 px-6 py-12 text-center">
      {icon && <div className="mb-1 text-leaf">{icon}</div>}
      <h2 className="text-lg">{title}</h2>
      {children && <p className="text-soft">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
/** A part that breaks, or can't be loaded because a new version went online, is replaced alone. Without this the whole page would go blank. */
export class Safe extends Component<{ at?: string; instead: ReactNode; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  /** Another page gets a chance of its own. */
  override componentDidUpdate(before: { at?: string }) { if (this.state.broken && before.at !== this.props.at) this.setState({ broken: false }); }
  override render() { return this.state.broken ? this.props.instead : this.props.children; }
}
export const LoadAgain = () => (
  <Empty title="This page did not load" action={<Button kind="primary" onClick={() => location.reload()}>Load it again</Button>}>There may be a new version. Everything you saved is safe.</Empty>
);
/** A table wider than a small screen: it scrolls inside its own frame, by touch or with the arrow keys. */
export const Wide = ({ label, className, children }: { label: string; className?: string | undefined; children: ReactNode }) => (
  <div role="region" aria-label={label} tabIndex={0} className={cx('overflow-x-auto', className)}>{children}</div>
);
export function Bones({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cx('animate-pulse-slow space-y-3 p-4', className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-2">
          <div className="h-3.5 rounded bg-line" style={{ width: `${70 - ((i * 17) % 35)}%` }} />
          <div className="h-3 rounded bg-line/70" style={{ width: `${90 - ((i * 23) % 40)}%` }} />
        </div>
      ))}
    </div>
  );
}

// ── Forms ─────────────────────────────────────────────────────────────────────

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null | undefined; children: (id: string, describedBy: string | undefined) => ReactNode; className?: string }) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div className={cx('space-y-1', className)}>
      <label htmlFor={id} className="block font-[560]">{label}</label>
      {children(id, hint || error ? note : undefined)}
      {error ? <p id={note} className="text-sm text-stop">{error}</p> : hint ? <p id={note} className="text-sm text-soft">{hint}</p> : null}
    </div>
  );
}
export function Choice<T extends string>({ label, value, onChange, options, columns = 1 }: { label: string; value: T | null; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode; note?: ReactNode; disabled?: boolean }>; columns?: 1 | 2 }) {
  const name = useId();
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 font-[560]">{label}</legend>
      <div className={cx('grid gap-1.5', columns === 2 && 'sm:grid-cols-2')}>
        {options.map((o) => (
          <label key={o.value} className={cx('flex min-h-11 items-center gap-2.5 rounded-md border px-3 py-2 transition-colors', o.disabled ? 'border-line bg-well text-faint' : 'cursor-pointer bg-white hover:border-leaf', value === o.value ? 'border-leaf bg-leaf-wash' : 'border-edge')}>
            <input type="radio" name={name} className="size-4 accent-leaf" checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} />
            <span className="min-w-0 flex-1">
              <span className="block">{o.label}</span>
              {o.note && <span className="block text-sm text-soft">{o.note}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function Tick({ checked, onChange, children, invalid }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; invalid?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input type="checkbox" className={cx('mt-0.5 size-[18px] shrink-0 accent-leaf', invalid && 'outline-2 outline-offset-2 outline-stop')} checked={checked} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

// ── Dialog, built on the browser's own so focus and Escape behave ─────────────

export function Dialog({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const node = ref.current!;
    if (!node.open) node.showModal();
    // An answer can add a question below it. The dialog then grows downwards while there is
    // room, so nothing slides away from under the pointer.
    let top: number | null = null;
    const hold = () => { top = node.getBoundingClientRect().top; };
    const place = () => {
      const room = innerHeight - node.offsetHeight;
      node.style.marginTop = top === null ? '' : `${Math.max(0, Math.min(top, Math.max(room / 2, room - innerHeight * 0.04)))}px`;
    };
    const centre = () => { top = null; place(); };
    const size = new ResizeObserver(place);
    size.observe(node);
    node.addEventListener('click', hold, true);
    addEventListener('resize', centre);
    return () => { size.disconnect(); node.removeEventListener('click', hold, true); removeEventListener('resize', centre); node.close(); };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cx('max-h-[min(92dvh,760px)] w-[calc(100vw-24px)] animate-arrive overflow-hidden rounded-lg bg-white p-0 shadow-panel', wide ? 'max-w-[880px]' : 'max-w-[520px]')}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="flex max-h-[min(92dvh,760px)] flex-col">
        <header className="flex items-center gap-3 border-b border-line py-3 pr-2.5 pl-5">
          <h2 id={titleId} className="flex-1 text-lg">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X size={18} /></IconButton>
        </header>
        <div className="scroll flex-1 space-y-4 px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-paper px-5 py-3">{footer}</footer>}
      </div>
    </dialog>
  );
}

// ── Menu ──────────────────────────────────────────────────────────────────────

/** `hint` is the tooltip, for a button whose name has to repeat what is written on it. */
export function Menu({ label, hint = label, trigger, items, align = 'right', className }: { label: string; hint?: string; trigger: ReactNode; items: Array<{ label: ReactNode; icon?: ReactNode; note?: ReactNode; onPick: () => void; disabled?: boolean; danger?: boolean } | null>; align?: 'left' | 'right'; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // Near the bottom of the screen there is no room below, so it opens upwards.
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    if (!open) return setUp(false);
    const list = box.current!.querySelector('[role=menu]')!.getBoundingClientRect();
    const at = button.current!.getBoundingClientRect();
    setUp(list.bottom > innerHeight - 8 && at.top > list.height + 8);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    box.current?.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus();
    return () => document.removeEventListener('mousedown', away);
  }, [open]);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); button.current?.focus(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <div ref={box} className="relative" onKeyDown={keys}>
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={hint} className={className} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && (
        <div role="menu" aria-label={label} className={cx('absolute z-30 min-w-56 animate-arrive rounded-md border border-line bg-white p-1 shadow-lift', align === 'right' ? 'right-0' : 'left-0', up ? 'bottom-full mb-1' : 'top-full mt-1')}>
          {items.map((item, i) =>
            item ? (
              <button key={i} role="menuitem" type="button" disabled={item.disabled} onClick={() => { setOpen(false); item.onPick(); }} className={cx('flex w-full items-start gap-2.5 rounded-sm px-2.5 py-2 text-left hover:bg-well focus:bg-well focus:outline-none disabled:text-faint disabled:hover:bg-transparent', item.danger && 'text-stop')}>
                {item.icon && <span className="mt-0.5 shrink-0">{item.icon}</span>}
                <span>
                  <span className="block">{item.label}</span>
                  {item.note && <span className="block text-sm text-soft">{item.note}</span>}
                </span>
              </button>
            ) : <hr key={i} className="my-1 border-line" />,
          )}
        </div>
      )}
    </div>
  );
}

// ── Messages at the edge of the screen, also read out ─────────────────────────

interface Toast { id: number; tone: 'good' | 'stop' | 'plain'; text: ReactNode }
const ToastContext = createContext<(text: ReactNode, tone?: Toast['tone']) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);
export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(1);
  const show = useCallback((text: ReactNode, tone: Toast['tone'] = 'good') => {
    const id = next.current++;
    setList((l) => [...l.slice(-2), { id, tone, text }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), tone === 'stop' ? 7000 : 4200);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-10 z-50 flex flex-col items-center gap-2 px-4 lg:top-auto lg:right-auto lg:bottom-4 lg:left-[76px] lg:items-start" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto flex max-w-lg animate-arrive items-start gap-2.5 rounded-md px-3.5 py-2.5 text-white shadow-panel lg:max-w-[260px]', t.tone === 'stop' ? 'bg-stop' : 'bg-rail')}>
            {t.tone === 'stop' ? <WarningCircle size={20} weight="fill" className="mt-px shrink-0" aria-hidden /> : <CheckCircle size={20} weight="fill" className="mt-px shrink-0 text-marigold" aria-hidden />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}

// ── Doing something and showing how it went ───────────────────────────────────

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export function useDo() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const live = useRef(true);
  const running = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  /** Returns true when it worked. A second click while busy does nothing. */
  const run = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
      return true;
    } catch (e) {
      if (live.current) setError(e instanceof ApiError ? e : new ApiError(0, 'fault', 'Something went wrong. Please try again.'));
      return false;
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  }, []);
  return useMemo(() => ({ busy, error, run, clear: () => setError(null) }), [busy, error, run]);
}

/** Re-renders on a steady beat so "4 min left" and "overdue" stay true. */
export function useTick(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
