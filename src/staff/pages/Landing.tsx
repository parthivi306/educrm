import { ArrowRight, Browser, CircleNotch, DeviceMobile, IdentificationBadge, WifiHigh } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import type { Role } from '../../shared/policy.ts';
import { Button, Monogram, Notice, useDo } from '../../ui/kit.tsx';
import { Mark } from '../../ui/Mark.tsx';
import { openWorkspace } from '../lib/api.ts';
import { arrive, keepOpener } from '../lib/seat.ts';
import { PARTS } from '../lib/windows.ts';

const DOES: Record<Role, string> = {
  counsellor: 'Answers, calls and guides students, and sees only their own.',
  lead: 'Sees who got each enquiry and why, moves students, approves counsellors.',
  manager: 'Approves and stops people, sees where students are lost, reads the log.',
  it: 'Approves browsers and networks, prepares accounts, and sees no student. This computer is ready.',
};
const CHECKS = [
  [Browser, 'A browser that IT has approved'],
  [WifiHigh, 'An office network'],
  [IdentificationBadge, 'A password and a passkey'],
] as const;

/** The first page of a test site. An office never sees it: there, the start address is the sign-in page. */
export function Landing() {
  const [, go] = useLocation();
  useEffect(() => { document.title = 'EduCRM'; }, []);
  const { busy, error, run } = useDo();
  const [last] = useState(() => localStorage.getItem('last-workspace'));
  const [chosen, setChosen] = useState('');
  const start = (as = '') => {
    setChosen(as);
    void run(async () => {
      const { workspace: id, opener } = await openWorkspace();
      localStorage.setItem('last-workspace', id);
      // IT's own computer comes first, as on the first day of an office. Whoever sits anywhere else has to ask.
      keepOpener(id, opener);
      await arrive(id, 'it');
      go(`/w/${id}${as && `?as=${as}`}`);
    });
  };
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,11fr)_minmax(0,10fr)]">
      <section className="flex flex-col justify-between gap-9 px-6 py-7 sm:px-12 lg:px-14 xl:px-16">
        <div className="flex items-center gap-2.5 text-lg font-[600]"><Mark /> EduCRM</div>
        <div className="max-w-[560px]">
          <h1 className="text-2xl font-[640] sm:text-3xl">Every conversation with a student, on one timeline</h1>
          <p className="mt-4 text-lg text-soft">The CRM for TAWG's counsellors. It opens only on registered office browsers, and it never shows a student's phone number to anyone.</p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Button kind="primary" size="lg" busy={busy && !chosen} disabled={busy} onClick={() => start()}>Open a test workspace {!busy && <ArrowRight size={18} aria-hidden />}</Button>
            {last && <Button size="lg" kind="quiet" onClick={() => go(`/w/${last}`)}>Return to my last one</Button>}
          </div>
          <p className="mt-3 max-w-[52ch] text-sm text-soft">The CRM will refuse you first: nobody has registered your browser. You then approve it as the IT approver. Everybody in it is made up, and it is erased after 24 hours.</p>
          {error && <div className="mt-4"><Notice tone="stop">{error.message}</Notice></div>}
        </div>
        <div className="max-w-[640px] border-t border-line pt-4">
          <h2 className="text-base">Before any record opens, the server checks</h2>
          <ul className="mt-2 flex flex-wrap gap-x-7 gap-y-1.5 text-soft">{CHECKS.map(([Icon, text]) => <li key={text} className="flex items-center gap-2"><Icon size={18} className="text-leaf" aria-hidden /> {text}</li>)}</ul>
        </div>
      </section>
      <section className="flex flex-col justify-center bg-rail px-6 py-8 text-white on-dark sm:px-12 lg:px-10 xl:px-14" aria-labelledby="parts">
        <h2 id="parts" className="text-xl">Or start in one of the roles</h2>
        <p className="mt-1 text-rail-soft">Inside, you can switch between them at any time.</p>
        <ul className="mt-5 space-y-2.5">
          {PARTS.map((p) => (
            <li key={p.login}>
              <button type="button" disabled={busy} onClick={() => start(p.login)} className="group flex w-full items-center gap-4 rounded-lg bg-white/8 px-4 py-3 text-left transition-colors hover:bg-white/14 disabled:opacity-60">
                <Monogram name={p.name} size={42} className="bg-marigold text-rail" />
                <span className="min-w-0 flex-1">
                  <span className="block"><b className="text-lg">{p.label}</b> <span className="text-rail-soft">{p.name}</span></span>
                  <span className="block text-rail-soft">{DOES[p.role]}</span>
                </span>
                {busy && chosen === p.login ? <CircleNotch size={20} className="animate-spin text-marigold" aria-hidden /> : <ArrowRight size={20} className="text-rail-soft transition-transform group-hover:translate-x-0.5 group-hover:text-white" aria-hidden />}
              </button>
            </li>
          ))}
          <li className="flex items-center gap-4 rounded-lg border border-dashed border-white/30 px-4 py-3">
            <span className="flex size-[42px] shrink-0 items-center justify-center rounded-md bg-white/12"><DeviceMobile size={22} aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="block"><b className="text-lg">Student</b> <span className="text-rail-soft">Aarav Sharma</span></span>
              <span className="block text-rail-soft">You play the student too. Inside, press Student at the top, or start a call: the private page opens in a second window.</span>
            </span>
          </li>
        </ul>
      </section>
    </main>
  );
}
