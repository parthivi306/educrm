import { ClipboardText, ShieldSlash } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

/** One look for every refusal: what was refused, why, and who can change it. It never says more than the person may know. */
export function Denied({ title, children, facts, recorded, action }: { title: string; children: ReactNode; facts?: Array<[string, ReactNode]>; recorded: ReactNode; action?: ReactNode }) {
  return (
    <section aria-labelledby="denied" className="animate-arrive overflow-hidden rounded-lg border border-stop-line bg-white shadow-lift">
      <header className="flex items-center gap-4 border-b border-stop-line bg-stop-tint px-5 py-4 sm:px-6">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-stop text-white" aria-hidden><ShieldSlash size={26} weight="fill" /></span>
        <div role="alert"><p className="font-[600] text-stop">Access denied</p><h1 id="denied" className="text-xl">{title}</h1></div>
      </header>
      <div className="space-y-5 px-5 py-5 sm:px-6">
        {children}
        {action}
      </div>
      {facts && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line px-5 py-4 text-sm sm:grid-cols-4 sm:px-6">
          {facts.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-soft">{name}</dt><dd className="font-[560] [overflow-wrap:anywhere]">{value}</dd></div>)}
        </dl>
      )}
      <footer className="flex items-center gap-2 border-t border-line bg-well px-5 py-3 text-sm text-soft sm:px-6"><ClipboardText size={17} className="shrink-0" aria-hidden /><span>{recorded}</span></footer>
    </section>
  );
}
/** Short enough to read out, and the same on the refused screen, in IT's list and in the alert. */
export const requestRef = (id: string): string => id.slice(-5).toUpperCase();
