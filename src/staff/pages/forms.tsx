import { ArrowSquareOut, Copy, PaperPlaneTilt } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { CHANNELS, PERMISSION_CHANNELS, type PermissionChannel } from '../../shared/domain.ts';
import { ApiError, Button, Dialog, Field, Notice, Tick, useDo, useToast } from '../../ui/kit.tsx';
import { useSession } from '../lib/session.tsx';

/** The office keeps its own website form. Whatever it sends lands in the same queue as every other enquiry. */
export function ConnectFormDialog({ onClose, onConnected }: { onClose: () => void; onConnected: () => void }) {
  const { api, me } = useSession();
  const [label, setLabel] = useState('');
  const [consent, setConsent] = useState('');
  const [channels, setChannels] = useState<PermissionChannel[]>(['call', 'whatsapp']);
  const [key, setKey] = useState<string | null>(null);
  const { busy, error, run } = useDo();
  const ready = label.trim() && consent.trim().length >= 20 && channels.length > 0;
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (ready) void run(async () => { setKey((await api.post<{ key: string }>('/forms', { label, consent, channels })).key); onConnected(); });
  };
  if (key) return <KeyDialog label={label} secret={key} onClose={onClose} />;
  const example = () => { setLabel('Contact page'); setConsent('I agree that a counsellor may call me or send me a WhatsApp message about my enquiry.'); setChannels(['call', 'whatsapp']); };
  return (
    <Dialog title="Connect a website form" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!ready} onClick={() => save()}>Connect and get a key</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <p className="text-soft">Keep the form you have. Your website passes each enquiry on, and it joins the queue like any other.{me.demo && <> <button type="button" className="text-leaf underline" onClick={example}>Fill in an example</button></>}</p>
      <form onSubmit={save} className="space-y-4">
        <Field label="Name of the form">{(id) => <input id={id} className="field" maxLength={60} placeholder="Contact page" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />}</Field>
        <Field label="The sentence next to its tick box" hint="Copy it exactly. It is stored with each enquiry, to show what the visitor agreed to.">{(id, by) => <textarea id={id} aria-describedby={by} className="field min-h-20" maxLength={600} value={consent} onChange={(e) => setConsent(e.target.value)} />}</Field>
        <fieldset>
          <legend className="mb-2 font-[560]">What does that sentence allow?</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">{PERMISSION_CHANNELS.map((c) => <Tick key={c} checked={channels.includes(c)} onChange={(on) => setChannels(on ? [...channels, c] : channels.filter((x) => x !== c))}>{CHANNELS[c]}</Tick>)}</div>
          <p className="mt-2 text-sm text-soft">Any other channel stays off until the student allows it.</p>
        </fieldset>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/** Everything a website developer needs, on one screen. The key is shown this once. */
function KeyDialog({ label, secret, onClose }: { label: string; secret: string; onClose: () => void }) {
  const { api, me } = useSession();
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const test = useDo();
  const address = `${location.origin}/api/hooks/leads/${api.workspace}`;
  const sample = { id: '10482', name: 'Nitin Verma', mobile: '98765 43210', course: 'Online MBA', language: 'Hindi', message: 'Fees kitni hai?', campaign: 'diwali', consent: true };
  const request = `POST ${address}\nAuthorization: Bearer ${secret}\nContent-Type: application/json\n\n${JSON.stringify(sample, null, 2)}`;
  const copy = () => void navigator.clipboard.writeText(request).then(() => toast('Copied, with the key'), () => toast('Copying was not allowed. Please select the text.', 'stop'));
  // A real request with the real key, as the website's server would send it.
  const send = () => void test.run(async () => {
    const someone = `5${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    const response = await fetch(address, { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...sample, id: `test-${Date.now()}`, name: 'Reema Joshi', mobile: someone, message: 'Kal subah 11 baje call karna, fees samajhni hai.' }) });
    const answer = await response.json();
    if (!response.ok) throw new ApiError(response.status, answer.error.code, answer.error.message);
    setLink(answer.link);
  });
  return (
    <Dialog title={`${label} is connected`} onClose={onClose} wide footer={<><Button icon={<Copy size={17} aria-hidden />} onClick={copy}>Copy for the website’s developer</Button><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <p className="text-soft">The website’s own server sends this after someone presses its button. The key is not shown again, so copy it now. It can add an enquiry and read nothing.</p>
      <pre tabIndex={0} aria-label="Request to send" className="scroll max-h-72 overflow-auto rounded-md bg-rail px-4 py-3 font-mono text-[13px] leading-relaxed text-white on-dark">{request}</pre>
      <ul className="list-disc space-y-1 pl-5 text-sm text-soft">
        <li>Needed: <b className="text-ink">id</b>, <b className="text-ink">name</b>, <b className="text-ink">mobile</b> and <b className="text-ink">consent</b>. The same id twice is saved once, so trying again is safe.</li>
        <li>The answer has a link. Show it as a button on your thank-you page, and the visitor can chat with the counsellor at once.</li>
      </ul>
      {me.demo && (link
        ? <Notice tone="good" title="Reema Joshi is in the queue" action={<Button size="sm" icon={<ArrowSquareOut size={15} aria-hidden />} onClick={() => { window.open(link, '_blank', 'noopener'); setLink(null); }}>Open her page</Button>}>A counsellor who speaks Hindi was asked first. Sign in as Priya in another tab to see it.</Notice>
        : <Button busy={test.busy} icon={<PaperPlaneTilt size={17} aria-hidden />} onClick={send}>Send a test enquiry</Button>)}
      {test.error && <Notice tone="stop">{test.error.message}</Notice>}
    </Dialog>
  );
}
