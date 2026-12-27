import { cx } from '../ui/kit.tsx';

/** One thing at a time. Everything else is named, and one click away. */
export function Tabs<T extends string>({ label, tabs, now, onPick }: { label: string; tabs: Array<[id: T, text: string, waiting?: number]>; now: T; onPick: (id: T) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]" role="tablist" aria-label={label}>
      {tabs.map(([id, text, waiting]) => (
        <button key={id} type="button" role="tab" aria-selected={now === id} onClick={() => onPick(id)} className={cx('min-h-10 border-b-[3px] px-3.5 font-[560] whitespace-nowrap', now === id ? 'border-leaf text-ink' : 'border-transparent text-soft hover:text-ink')}>{text}{!!waiting && <span className="ml-1.5 rounded-sm bg-due-tint px-1.5 text-sm text-due">{waiting}</span>}</button>
      ))}
    </div>
  );
}
