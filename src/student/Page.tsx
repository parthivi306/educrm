import type { ReactNode } from 'react';
import type { Language } from '../shared/domain.ts';
import { Mark } from '../ui/Mark.tsx';
import { cx } from '../ui/kit.tsx';

export function LanguageSwitch({ language, onChange }: { language: Language; onChange: (l: Language) => void }) {
  return (
    <div className="flex rounded-md border border-edge bg-white p-0.5" role="group" aria-label="Language / भाषा">
      {([['en', 'English'], ['hi', 'हिंदी']] as const).map(([l, name]) => <button key={l} type="button" lang={l} aria-pressed={language === l} onClick={() => onChange(l)} className={cx('min-h-9 rounded-sm px-3 text-sm', language === l ? 'bg-leaf text-white' : 'text-soft')}>{name}</button>)}
    </div>
  );
}

export function Page({ language, onLanguage, children }: { language: Language; onLanguage?: (l: Language) => void; demo?: boolean; children: ReactNode }) {
  return (
    <div lang={language} className="mx-auto min-h-dvh max-w-[480px] px-5 pt-4 pb-10">
      <header className="mb-7 flex items-center justify-between"><span className="flex items-center gap-2 font-[600]"><Mark size={28} /> EduCRM</span>{onLanguage && <LanguageSwitch language={language} onChange={onLanguage} />}</header>
      <main>{children}</main>
    </div>
  );
}
