import { Microphone, MicrophoneSlash, PhoneDisconnect, VideoCamera, VideoCameraSlash, X } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { describe, mediaFlows, mediaProblem, openMedia, type IcePlan, type Media } from '../../ui/media.ts';
import { ApiError, Button, IconButton, Monogram, Tag, cx, useTick } from '../../ui/kit.tsx';
import { firstName, runningTime, talkTime } from '../../ui/words.ts';
import { liveTopics } from './live.ts';
import { useSession } from './session.tsx';

export type CallKind = 'voice' | 'video' | 'phone';
interface Current {
  id: string | null;
  studentId: string;
  name: string;
  kind: CallKind;
  phase: 'starting' | 'ringing' | 'connecting' | 'connected' | 'ended';
  /** This computer's clock, for the running timer. */
  since: number | null;
  result: string | null;
  talked: number;
}
interface Calls {
  current: Current | null;
  start: (student: { id: string; name: string }, kind: CallKind) => Promise<void>;
}
const CallContext = createContext<Calls>({ current: null, start: async () => undefined });
export const useCalls = () => useContext(CallContext);

const RESULT: Record<string, string> = { missed: 'No answer', declined: 'Declined', failed: "The call couldn't connect. Use chat, or try again.", cancelled: 'Cancelled', completed: 'Call finished' };

/** Lives above the pages, so looking at another student doesn't cut the call. */
export function CallProvider({ children }: { children: ReactNode }) {
  const { api, me, base } = useSession();
  const queries = useQueryClient();
  const [current, setCurrent] = useState<Current | null>(null);
  const [muted, setMuted] = useState(false);
  const [hidden, setHidden] = useState(false);
  const media = useRef<Media | null>(null);
  const live = useRef<Current | null>(null);
  const answered = useRef(false);
  const [streams, setStreams] = useState<{ local: MediaStream; remote: MediaStream } | null>(null);
  const [, go] = useLocation();

  const update = useCallback((patch: Partial<Current>) => {
    if (!live.current) return;
    live.current = { ...live.current, ...patch };
    setCurrent(live.current);
  }, []);
  const release = useCallback(() => {
    media.current?.stop();
    media.current = null;
    setStreams(null);
  }, []);
  const finish = useCallback((result: string) => {
    const c = live.current;
    if (!c || c.phase === 'ended') return;
    release();
    update({ phase: 'ended', result, talked: c.since ? Math.round((Date.now() - c.since) / 1000) : 0 });
    void queries.invalidateQueries({ queryKey: ['student', c.studentId] });
  }, [queries, release, update]);

  /** Reads where the call stands. The other side may have answered, declined or hung up. */
  const check = useCallback(async () => {
    const c = live.current;
    if (!c?.id || c.phase === 'ended') return;
    try {
      const now = await api.get<{ state: string; answer: string | null; endReason: string | null }>(`/calls/${c.id}`);
      if (live.current?.id !== c.id) return;
      if (now.state === 'ended') return finish(RESULT[now.endReason ?? 'completed'] ?? 'Call finished');
      if (now.state === 'answered' && now.answer && media.current && !answered.current) {
        answered.current = true;
        update({ phase: 'connecting' });
        await media.current.peer.setRemoteDescription({ type: 'answer', sdp: now.answer });
      }
      if (now.state === 'connected' && live.current.phase !== 'connected') update({ phase: 'connected', since: Date.now() });
    } catch {
      // The next beat or live message looks again.
    }
  }, [api, finish, update]);

  const studentId = current && current.phase !== 'ended' ? current.studentId : null;
  useEffect(() => {
    if (!studentId) return;
    const topic = `student:${studentId}`;
    const look = () => void check();
    liveTopics.addEventListener(topic, look);
    const timer = setInterval(look, current?.phase === 'connected' ? 20_000 : 4_000);
    return () => { liveTopics.removeEventListener(topic, look); clearInterval(timer); };
  }, [studentId, current?.phase, check]);

  const end = useCallback(async (failed = false) => {
    const c = live.current;
    if (!c) return;
    finish(failed ? RESULT['failed']! : c.since ? RESULT['completed']! : RESULT['cancelled']!);
    if (c.id) await api.post(`/calls/${c.id}/end`, { failed }).catch(() => undefined);
    void queries.invalidateQueries({ queryKey: ['student', c.studentId] });
  }, [api, finish, queries]);

  const start = useCallback<Calls['start']>(async (student, kind) => {
    if (live.current && live.current.phase !== 'ended') return;
    answered.current = false;
    setMuted(false);
    setHidden(false);
    live.current = { id: null, studentId: student.id, name: student.name, kind, phase: 'starting', since: null, result: null, talked: 0 };
    setCurrent(live.current);
    try {
      if (kind !== 'phone') {
        // The microphone and the relay are ready before the student's page rings.
        const plan = await api.post<IcePlan>('/calls/ice');
        media.current = await openMedia(plan, kind === 'video', (state) => {
          if (state === 'failed') void end(true);
          if (state === 'connected' && media.current && live.current?.id) {
            const id = live.current.id;
            void mediaFlows(media.current.peer).then((flows) => (flows ? api.post(`/calls/${id}/connected`).then(check) : end(true))).catch(() => undefined);
          }
        });
        setStreams({ local: media.current.local, remote: media.current.remote });
      }
      const { callId } = await api.post<{ callId: string }>(`/students/${student.id}/calls`, { kind });
      update({ id: callId, phase: 'ringing' });
      if (media.current) await api.post(`/calls/${callId}/offer`, { sdp: await describe(media.current.peer, 'offer') });
      void queries.invalidateQueries({ queryKey: ['student', student.id] });
    } catch (e) {
      const c = live.current;
      if (c?.id) void api.post(`/calls/${c.id}/end`, { failed: true }).catch(() => undefined);
      release();
      update({ phase: 'ended', result: e instanceof ApiError ? e.message : mediaProblem(e) });
    }
  }, [api, check, end, queries, release, update]);

  // Closing the tab must not leave a microphone open.
  useEffect(() => release, [release]);
  const value = useMemo(() => ({ current, start }), [current, start]);
  const close = () => { live.current = null; setCurrent(null); };
  const flip = (track: 'audio' | 'video', off: boolean) => { for (const t of (track === 'audio' ? streams?.local.getAudioTracks() : streams?.local.getVideoTracks()) ?? []) t.enabled = !off; };

  return (
    <CallContext value={value}>
      {children}
      {current && (
        <CallCard
          call={current} streams={streams} muted={muted} hidden={hidden} demo={me.demo}
          onMute={() => { flip('audio', !muted); setMuted(!muted); }}
          onHide={() => { flip('video', !hidden); setHidden(!hidden); }}
          onEnd={() => void end()}
          onAnswer={() => void api.tell('/demo/answer', { callId: current.id }).then(check).catch(() => undefined)}
          onClose={close}
          onOutcome={() => { close(); go(`${base}/students/${current.studentId}?do=outcome`); }}
        />
      )}
    </CallContext>
  );
}

function CallCard({ call, streams, muted, hidden, demo, onMute, onHide, onEnd, onAnswer, onClose, onOutcome }: {
  call: Current; streams: { local: MediaStream; remote: MediaStream } | null; muted: boolean; hidden: boolean; demo: boolean;
  onMute: () => void; onHide: () => void; onEnd: () => void; onAnswer: () => void; onClose: () => void; onOutcome: () => void;
}) {
  const now = useTick(1000);
  const name = firstName(call.name);
  const phone = call.kind === 'phone';
  const words = { starting: phone ? 'Starting' : 'Getting the microphone ready', ringing: phone ? `Ringing ${name}'s phone` : `Ringing on ${name}'s private page`, connecting: 'Connecting', connected: runningTime(((now - (call.since ?? now)) / 1000) | 0), ended: call.result ?? 'Call finished' }[call.phase];
  const over = call.phase === 'ended';
  return (
    <section aria-label={`Call with ${call.name}`} className="fixed right-4 bottom-4 z-40 w-[min(360px,calc(100vw-32px))] animate-arrive overflow-hidden rounded-lg bg-rail text-white shadow-panel on-dark">
      {call.kind === 'video' && streams && !over && (
        <div className="relative aspect-video bg-black">
          <Stream stream={streams.remote} className="size-full object-cover" label={`${name}'s video`} />
          <Stream stream={streams.local} muted className="absolute right-2 bottom-2 h-20 rounded-md border border-white/30 object-cover" label="Your video" />
        </div>
      )}
      {call.kind === 'voice' && streams && !over && <Stream stream={streams.remote} audio label={`${name}'s voice`} />}
      <div className="p-4">
        <div className="flex items-center gap-3">
          <Monogram name={call.name} className="bg-white/12 text-white" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-[600]">{call.name}</div>
            <div className={cx('text-sm', call.phase === 'connected' ? 'text-marigold' : 'text-rail-soft')} role="status">{words}</div>
          </div>
          {phone && <Tag tone="dashed" className="border-white/40 text-rail-soft">Simulated</Tag>}
          {over && <IconButton label="Close" className="text-white hover:bg-white/10 hover:text-white" onClick={onClose}><X size={18} /></IconButton>}
        </div>
        {phone && call.phase === 'ringing' && (
          <div className="mt-3 rounded-md bg-white/8 p-3 text-sm text-rail-soft">
            No real number is dialled. Answer on the sample phone{demo ? ', or pick up here.' : '.'}
            {demo && <Button size="sm" className="mt-2" onClick={onAnswer}>Pick up as {name}</Button>}
          </div>
        )}
        {over ? (
          call.talked > 0 && (
            <div className="mt-3 space-y-2.5 text-sm text-rail-soft">
              <p>Talked for {talkTime(call.talked)}. Write down what you agreed while it is fresh.</p>
              <Button kind="due" size="sm" onClick={onOutcome}>Record outcome</Button>
            </div>
          )
        ) : (
          <div className="mt-3.5 flex gap-2">
            {!phone && <IconButton label={muted ? 'Turn the microphone on' : 'Mute'} aria-pressed={muted} onClick={onMute} className={cx('size-10', muted ? 'bg-white text-rail hover:bg-white' : 'bg-white/12 text-white hover:bg-white/20 hover:text-white')}>{muted ? <MicrophoneSlash size={19} /> : <Microphone size={19} />}</IconButton>}
            {call.kind === 'video' && <IconButton label={hidden ? 'Turn the camera on' : 'Turn the camera off'} aria-pressed={hidden} onClick={onHide} className={cx('size-10', hidden ? 'bg-white text-rail hover:bg-white' : 'bg-white/12 text-white hover:bg-white/20 hover:text-white')}>{hidden ? <VideoCameraSlash size={19} /> : <VideoCamera size={19} />}</IconButton>}
            <Button kind="danger" className="ml-auto min-h-10" icon={<PhoneDisconnect size={18} weight="fill" aria-hidden />} onClick={onEnd}>{call.phase === 'connected' ? 'End call' : 'Cancel'}</Button>
          </div>
        )}
      </div>
    </section>
  );
}

function Stream({ stream, muted, audio, className, label }: { stream: MediaStream; muted?: boolean; audio?: boolean; className?: string; label: string }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
  }, [stream]);
  return audio ? <audio ref={ref} autoPlay aria-label={label} /> : <video ref={ref} autoPlay playsInline muted={muted} className={className} aria-label={label} />;
}
