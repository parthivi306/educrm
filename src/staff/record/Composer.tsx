import { CalendarPlus, CaretDown, PaperPlaneRight, WarningCircle } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { findContacts } from '../../shared/contacts.ts';
import { CHANNELS, TEMPLATES, type TemplateId } from '../../shared/domain.ts';
import { DAY, dayAndTimeIn, fullDate } from '../../shared/time.ts';
import { CHANNEL_ICON, TransportTag } from '../../ui/channels.tsx';
import { Button, Dialog, Menu, cx, useDo, useToast } from '../../ui/kit.tsx';
import { channelVia, channelWord, courseName, firstName } from '../../ui/words.ts';
import { keepDraft, readDraft } from '../lib/drafts.ts';
import { refresh } from '../lib/refresh.ts';
import { useSession } from '../lib/session.tsx';
import type { StudentRecord } from '../lib/types.ts';
import { usePrivateLink } from './link.ts';
import { When, quickTimes } from './When.tsx';

const OUT = ['chat', 'whatsapp', 'sms', 'email'] as const;
type Out = (typeof OUT)[number];

/** What the server will fill in, shown before sending. */
export function preview(record: StudentRecord, template: TemplateId, sendAt: number | null): string {
  const app = record.applications.filter((a) => a.stage !== 'dropped').at(-1);
  const date = template === 'callback_confirm' && record.step ? record.step.due_at : (sendAt ?? record.now) + 3 * DAY;
  return TEMPLATES[template].text
    .replace('{name}', firstName(record.student.name))
    .replace('{programme}', app?.title ?? courseName(record.student.course))
    .replace('{date}', fullDate(date))
    .replace('{link}', '(a private link, made when this is sent)');
}

export function Composer({ record }: { record: StudentRecord }) {
  const { api, me } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const { student, permissions, contacts } = record;
  const name = firstName(student.name);

  /** An office without an account for this channel. Test workspaces simulate it. */
  const off = (c: Out) => me.channels[c].transport === 'unavailable';
  /** Why a channel can't be used right now, in words. */
  const closedFor = (c: Out): string | null => {
    if (c === 'chat') return null;
    if (off(c)) return me.channels[c].note;
    if (!permissions[c]) return `${name} has not allowed ${channelWord(c)} yet`;
    if (!permissions[c].allowed) return `${name} stopped ${channelWord(c)}`;
    if (c === 'email' ? !contacts.email : !contacts.phone) return `${name} has not shared ${c === 'email' ? 'an email address' : 'a phone number'}`;
    return null;
  };
  // Answer where the student last wrote, if they still allow it.
  const natural = useMemo<Out>(() => {
    const last = record.timeline.findLast((e) => e.kind === 'message' && e.direction === 'in')?.channel as Out | undefined;
    return last && OUT.includes(last) && !closedFor(last) ? last : 'chat';
  }, [student.id]);
  const [channel, setChannel] = useState<Out>(natural);
  const key = `${student.id}:${channel}`;
  const [draft, setDraft] = useState(() => readDraft(key));
  const [template, setTemplate] = useState<TemplateId | null>(null);
  const [later, setLater] = useState(false);
  const { busy, error, run, clear } = useDo();
  const link = usePrivateLink(record);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setDraft(readDraft(key)); setTemplate(null); clear(); }, [key]);
  const type = (text: string) => { const next = { ...draft, text }; setDraft(next); keepDraft(key, next); if (error) clear(); };
  useEffect(() => {
    const el = box.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 168)}px`; }
  }, [draft.text, channel, template]);

  const blocked = closedFor(channel);
  const status = me.channels[channel];
  const mustTemplate = channel === 'sms' || (channel === 'whatsapp' && !record.whatsappOpenUntil);
  // "r" goes straight to the message box. Never while typing somewhere else.
  useEffect(() => {
    const reply = (e: KeyboardEvent) => {
      if (e.key !== 'r' || e.ctrlKey || e.metaKey || e.altKey || !box.current || (e.target as HTMLElement).closest('input, textarea, select, dialog, [role=menu]')) return;
      e.preventDefault();
      box.current.focus();
    };
    addEventListener('keydown', reply);
    return () => removeEventListener('keydown', reply);
  }, []);
  const found = template ? [] : findContacts(draft.text);
  const canSend = !blocked && !busy && !found.length && (template ? true : !mustTemplate && !!draft.text.trim());

  const send = (sendAt: number | null) =>
    run(async () => {
      const out = await api.post<{ state: string }>(`/students/${student.id}/messages`, { clientId: draft.clientId, channel, body: template ? '' : draft.text, template, sendAt });
      keepDraft(key, { ...draft, text: '' });
      setDraft(readDraft(key));
      setTemplate(null);
      await refresh(queries, ['student', student.id]);
      if (sendAt) toast(`Scheduled for ${dayAndTimeIn(sendAt, record.now)}. Permission is checked again then.`);
      else if (channel === 'chat' && !record.online && out.state === 'saved') toast(`Saved. ${name} will see it when the private page is open.`);
      box.current?.focus();
    });

  const templates = channel === 'chat' ? [] : (Object.keys(TEMPLATES) as TemplateId[]);
  return (
    <div className="border-t border-line bg-white px-4 pt-2.5 pb-3 sm:px-5">
      <div className="mb-2 flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Send by">
        {OUT.map((c) => {
          const Icon = CHANNEL_ICON[c];
          const why = closedFor(c);
          return (
            <button key={c} type="button" role="radio" aria-checked={channel === c} title={why ?? undefined} onClick={() => setChannel(c)}
              className={cx('inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors', channel === c ? 'bg-leaf-tint font-[600] text-leaf-dark' : 'text-soft hover:bg-well', why && (c !== 'chat' && permissions[c] ? 'line-through decoration-stop/70' : 'opacity-70'))}>
              <Icon size={16} weight={channel === c ? 'fill' : 'regular'} aria-hidden /> {CHANNELS[c]}
            </button>
          );
        })}
        <span className="ml-auto flex items-center gap-2 text-sm text-soft">
          {!blocked && <TransportTag transport={status.transport} />}
        </span>
      </div>

      {blocked && off(channel) ? (
        <p className="rounded-md bg-well px-3 py-2.5">{blocked}. <span className="text-soft">Web chat works without one.</span></p>
      ) : blocked && channel !== 'chat' && !permissions[channel] ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-well px-3 py-2">
          <p className="min-w-0 flex-1">{blocked}. <span className="text-soft">Only {name} can, on the private page.</span></p>
          {link.via && <Button size="sm" busy={link.busy} onClick={link.send}>Send the link</Button>}
          {link.error && <p className="basis-full text-sm text-stop" role="alert">{link.error.message}</p>}
        </div>
      ) : blocked ? (
        <p className="flex items-center gap-2 rounded-md bg-stop-tint px-3 py-2.5 text-stop"><WarningCircle size={18} weight="fill" aria-hidden /> {blocked}. Choose a channel they agreed to.</p>
      ) : template || mustTemplate ? (
        <div className="rounded-md border border-edge p-2.5">
          {mustTemplate && !template && (
            <p className="mb-2 text-sm text-soft">{channel === 'sms' ? 'SMS in India must use a registered template.' : `More than 24 hours have passed since ${name}'s last WhatsApp message, so WhatsApp allows only approved templates.`}</p>
          )}
          <div className="flex flex-wrap gap-1.5">
            {templates.map((t) => (
              <button key={t} type="button" aria-pressed={template === t} onClick={() => setTemplate(template === t ? null : t)} className={cx('min-h-8 rounded-md border px-2.5 text-sm', template === t ? 'border-leaf bg-leaf-tint text-leaf-dark' : 'border-edge hover:border-leaf')}>{TEMPLATES[t].label}</button>
            ))}
          </div>
          {template && <p className="mt-2.5 border-t border-line pt-2.5">{preview(record, template, null)}</p>}
        </div>
      ) : (
        <textarea ref={box} rows={2} className="field resize-none" aria-label={`Message to ${name} ${channelVia(channel)}`} aria-invalid={found.length > 0 || undefined}
          placeholder={`Write to ${name} ${channelVia(channel)}`} value={draft.text} maxLength={2000}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            // Email needs new lines. Everywhere else, Enter sends.
            if (channel === 'email' ? e.ctrlKey || e.metaKey : !e.shiftKey) { e.preventDefault(); if (canSend) void send(null); }
          }} />
      )}
      {found.length > 0 && <p className="mt-1.5 flex items-start gap-1.5 text-sm text-stop" role="alert"><WarningCircle size={16} weight="fill" className="mt-0.5" aria-hidden /> Remove the {found[0]!.kind === 'phone' ? 'phone number' : found[0]!.kind === 'email' ? 'email address' : 'payment ID'}. Contact details can't be sent or saved.</p>}
      {error && <p className="mt-1.5 text-sm text-stop" role="alert">{error.message}</p>}
      {!blocked && (
        <div className="mt-2 flex items-center gap-2">
          <span className="hidden min-w-0 truncate text-sm text-soft md:block">
            {channel === 'chat' ? (record.online ? `${name} has the private page open` : `Waits on ${name}'s private page`) : channel === 'email' ? 'Ctrl + Enter sends' : template ? '' : mustTemplate ? '' : 'Enter sends, Shift + Enter starts a new line'}
          </span>
          <span className="ml-auto flex gap-2">
            {channel !== 'chat' && !mustTemplate && (
              <Menu label="Templates" align="right" className="inline-flex min-h-[38px] items-center gap-1 rounded-md px-2.5 text-soft hover:bg-well" trigger={<>Templates <CaretDown size={13} aria-hidden /></>}
                items={[...templates.map((t) => ({ label: TEMPLATES[t].label, onPick: () => setTemplate(t) })), ...(template ? [null, { label: 'Write my own', onPick: () => setTemplate(null) }] : [])]} />
            )}
            {channel !== 'chat' && <Button icon={<CalendarPlus size={17} aria-hidden />} disabled={!canSend} onClick={() => setLater(true)}>Send later</Button>}
            <Button kind="primary" busy={busy} disabled={!canSend} icon={<PaperPlaneRight size={17} weight="fill" aria-hidden />} onClick={() => void send(null)}>Send</Button>
          </span>
        </div>
      )}
      {later && <SendLater record={record} template={template} channel={channel} busy={busy} onClose={() => setLater(false)} onPick={(at) => void send(at).then((ok) => ok && setLater(false))} error={error?.message ?? null} />}
    </div>
  );
}

function SendLater({ record, template, channel, busy, error, onClose, onPick }: { record: StudentRecord; template: TemplateId | null; channel: Out; busy: boolean; error: string | null; onClose: () => void; onPick: (at: number) => void }) {
  const [at, setAt] = useState<number | null>(() => quickTimes(record.now)[0] ?? null);
  return (
    <Dialog title={channel === 'email' ? 'Send this email later' : `Send this ${channelWord(channel)} message later`} onClose={onClose} footer={<><Button onClick={onClose}>Back</Button><Button kind="primary" busy={busy} disabled={!at} onClick={() => at && onPick(at)}>Schedule</Button></>}>
      <When label="When should it go out?" value={at} onChange={setAt} now={record.now} error={error} />
      {template && <p className="rounded-md bg-leaf-tint px-3 py-2.5">{preview(record, template, at)}</p>}
      <p className="text-sm text-soft">At that moment the system checks permission, ownership and the contact again. If {firstName(record.student.name)} has withdrawn permission by then, it won't be sent.</p>
    </Dialog>
  );
}
