import { ArrowsInSimple, ArrowsOutSimple, CameraRotate, Microphone, MicrophoneSlash, PhoneDisconnect, VideoCamera, VideoCameraSlash, X } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import type { Transport } from '../../shared/domain.ts';
import { can } from '../../shared/policy.ts';
import { cameras, describe, hasPicture, mediaFlows, micProblem, openMedia, type IcePlan, type Media } from '../../ui/media.ts';
import { ApiError, Button, IconButton, Monogram, cx, useTick, useToast } from '../../ui/kit.tsx';
import { firstName, runningTime, talkTime } from '../../ui/words.ts';
import { liveTopics } from './live.ts';
import { onCall } from './presence.ts';
import { refresh } from './refresh.ts';
import { useSession } from './session.tsx';

export type CallKind = 'voice' | 'video' | 'phone';
interface Current {
  id: string | null;
  studentId: string;
  name: string;
  kind: CallKind;
  /** A phone call is simulated unless the office has a phone line for this student. */
  transport: Transport | null;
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

const MIC = {
  micBlocked: 'The microphone is blocked. Allow it from the address bar, then call again.',
  micMissing: 'No microphone was found on this device.',
  micBusy: 'Another app is using the microphone. Close it, then call again.',
};
const RESULT: Record<string, string> = { missed: 'No answer', declined: 'Declined', failed: "The call couldn't connect. Use chat, or try again.", cancelled: 'Cancelled', completed: 'Call finished', unreported: 'Closed here. The timeline fills in when the phone line reports.' };

/** Two real phones are on this call, and this screen only follows it. */
const onLine = (c: Current) => c.kind === 'phone' && !!c.transport && c.transport !== 'simulated';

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
  /** Counts up whenever a call lets go of the microphone, so a slow start notices that it was cancelled. */
  const turns = useRef(0);
  const [streams, setStreams] = useState<{ local: MediaStream; remote: MediaStream } | null>(null);
  /** With one camera there is nothing to change. */
  const [more, setMore] = useState(false);
  const toast = useToast();
  const [path, go] = useLocation();

  const update = useCallback((patch: Partial<Current>) => {
    if (!live.current) return;
    live.current = { ...live.current, ...patch };
    setCurrent(live.current);
  }, []);
  const release = useCallback(() => {
    turns.current += 1;
    media.current?.stop();
    media.current = null;
    setStreams(null);
  }, []);
  const finish = useCallback((result: string, seconds = 0) => {
    const c = live.current;
    if (!c || c.phase === 'ended') return;
    release();
    update({ phase: 'ended', result, talked: c.since ? Math.max(1, Math.round((Date.now() - c.since) / 1000)) : seconds });
    void refresh(queries, ['student', c.studentId]);
  }, [queries, release, update]);

  /** Reads where the call stands. The other side may have answered, declined or hung up. */
  const check = useCallback(async () => {
    const c = live.current;
    if (!c?.id || c.phase === 'ended') return;
    try {
      const now = await api.get<{ state: string; answer: string | null; endReason: string | null; seconds: number }>(`/calls/${c.id}`);
      if (live.current?.id !== c.id) return;
      if (now.state === 'ended') return finish(RESULT[now.endReason ?? 'completed'] ?? 'Call finished', now.seconds);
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
    finish(RESULT[failed ? 'failed' : c.since ? 'completed' : onLine(c) ? 'unreported' : 'cancelled']!);
    if (c.id) await api.post(`/calls/${c.id}/end`, { failed }).catch(() => undefined);
    void refresh(queries, ['student', c.studentId]);
  }, [api, finish, queries]);

  const start = useCallback<Calls['start']>(async (student, kind) => {
    if (live.current && live.current.phase !== 'ended') return;
    const turn = turns.current;
    const cancelled = () => turns.current !== turn;
    answered.current = false;
    setMuted(false);
    setHidden(false);
    live.current = { id: null, studentId: student.id, name: student.name, kind, transport: null, phase: 'starting', since: null, result: null, talked: 0 };
    setCurrent(live.current);
    try {
      if (kind !== 'phone') {
        // The microphone and the relay are ready before the student's page rings.
        const plan = await api.post<IcePlan>('/calls/ice');
        const opened = await openMedia(plan, kind === 'video', 'offer', (state) => {
          if (state === 'failed') void end(true);
          if (state === 'connected' && media.current && live.current?.id) {
            const id = live.current.id;
            void mediaFlows(media.current.peer).then((flows) => (live.current?.id !== id ? undefined : flows ? api.post(`/calls/${id}/connected`).then(check) : end(true))).catch(() => undefined);
          }
        });
        // The browser may still have been asking for the microphone when they pressed Cancel.
        if (cancelled()) return opened.stop();
        media.current = opened;
        setStreams({ local: opened.local, remote: opened.remote });
        if (kind === 'video') void cameras().then((all) => setMore(all.length > 1)).catch(() => undefined);
      }
      const { callId, transport } = await api.post<{ callId: string; transport: Transport }>(`/students/${student.id}/calls`, { kind });
      if (cancelled()) return void api.post(`/calls/${callId}/end`, { failed: false }).catch(() => undefined);
      update({ id: callId, transport, phase: 'ringing' });
      if (media.current) await api.post(`/calls/${callId}/offer`, { sdp: await describe(media.current.peer, 'offer') });
      void refresh(queries, ['student', student.id]);
    } catch (e) {
      if (cancelled()) return;
      const c = live.current;
      // Someone can decline before this browser has sent its details. The call itself then says how it ended.
      if (c?.id && e instanceof ApiError && e.code === 'too_late') return void check();
      if (c?.id) void api.post(`/calls/${c.id}/end`, { failed: true }).catch(() => undefined);
      release();
      const mic = micProblem(e);
      update({ phase: 'ended', result: mic ? MIC[mic] : e instanceof Error && e.message ? e.message : 'The call could not start. Please try again.' });
    }
  }, [api, check, end, queries, release, update]);

  // Closing the tab must not leave a microphone open.
  useEffect(() => release, [release]);
  // Nobody is signed out for being quiet while they talk.
  useEffect(() => { onCall(!!studentId); return () => onCall(false); }, [studentId]);
  const value = useMemo(() => ({ current, start }), [current, start]);
  const close = () => { live.current = null; setCurrent(null); };
  const turn = async () => {
    const label = await media.current?.nextCamera();
    // Windows adds the numbers of the maker and the model.
    toast(label ? `Now using ${label.replace(/\s*\([\da-f]{4}:[\da-f]{4}\)$/i, '')}` : 'No other camera could be opened', 'plain');
    setStreams((s) => s && { ...s });
  };
  const flip = (track: 'audio' | 'video', off: boolean) => { for (const t of (track === 'audio' ? streams?.local.getAudioTracks() : streams?.local.getVideoTracks()) ?? []) t.enabled = !off; };

  return (
    <CallContext value={value}>
      {children}
      {current && (
        <CallCard
          call={current} streams={streams} muted={muted} hidden={hidden} demo={me.demo} direct={!!me.channels.call.direct}
          onMute={() => { flip('audio', !muted); setMuted(!muted); }}
          onHide={() => { flip('video', !hidden); setHidden(!hidden); }}
          onCamera={more ? () => void turn() : null}
          onEnd={() => void end()}
          onAnswer={() => void api.tell('/demo/answer', { callId: current.id }).then(check).catch(() => undefined)}
          onClose={close}
          onOutcome={() => {
            close();
            // Stay where the counsellor is, if that is already this student.
            go(`${path.endsWith(`/${current.studentId}`) ? path : `${base}/${can(me.role, 'today.read') ? 'today' : 'students'}/${current.studentId}`}?do=outcome`);
          }}
        />
      )}
    </CallContext>
  );
}

function CallCard({ call, streams, muted, hidden, demo, direct, onMute, onHide, onCamera, onEnd, onAnswer, onClose, onOutcome }: {
  call: Current; streams: { local: MediaStream; remote: MediaStream } | null; muted: boolean; hidden: boolean; demo: boolean; direct: boolean;
  onMute: () => void; onHide: () => void; onCamera: (() => void) | null; onEnd: () => void; onAnswer: () => void; onClose: () => void; onOutcome: () => void;
}) {
  const now = useTick(1000);
  const name = firstName(call.name);
  const phone = call.kind === 'phone';
  const line = onLine(call);
  const words = { starting: phone ? 'Starting' : 'Getting the microphone ready', ringing: line ? 'Pick up the office phone' : phone ? `Ringing ${name}'s phone` : `Ringing on ${name}'s private page`, connecting: 'Connecting', connected: runningTime(((now - (call.since ?? now)) / 1000) | 0), ended: call.result ?? 'Call finished' }[call.phase];
  const over = call.phase === 'ended';
  const [large, setLarge] = useState(false);
  const video = call.kind === 'video' && !!streams && !over;
  const mine = video && hasPicture(streams.local);
  const blank = video && call.phase === 'connected' && !hasPicture(streams.remote);
  // Beside the conversation, never on top of the message box.
  return (
    <section aria-label={`Call with ${call.name}`} className={cx('fixed top-11 right-3 z-40 animate-arrive overflow-hidden rounded-lg bg-rail text-white shadow-panel on-dark min-[1180px]:top-auto min-[1180px]:bottom-3', video && large ? 'w-[min(760px,calc(100vw-24px))]' : 'w-[min(320px,calc(100vw-24px))] min-[1180px]:w-[294px]')}>
      {video && (
        <div className="relative aspect-video bg-black">
          <IconButton label={large ? 'Make the video smaller' : 'Make the video larger'} onClick={() => setLarge(!large)} className="absolute top-2 left-2 z-10 bg-rail/70 text-white hover:bg-rail hover:text-white">{large ? <ArrowsInSimple size={18} /> : <ArrowsOutSimple size={18} />}</IconButton>
          <Stream stream={streams.remote} className="size-full object-cover" label={`${name}'s video`} />
          {blank && <p className="absolute inset-x-12 top-0 bottom-16 flex items-center justify-center text-center text-sm text-rail-soft">{name} has no camera on. You can hear each other.</p>}
          {mine && <Stream key={streams.local.getVideoTracks()[0]?.id} stream={streams.local} muted className={cx('absolute right-2 bottom-2 rounded-md border border-white/30 object-cover', large ? 'h-28' : 'h-14')} label="Your video" />}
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
          {phone && !line && !over && <span className="rounded-sm border border-dashed border-rail-soft px-1.5 py-px text-xs">Simulated</span>}
          {over && <IconButton label="Close" className="text-white hover:bg-white/10 hover:text-white" onClick={onClose}><X size={18} /></IconButton>}
        </div>
        {!phone && !over && direct && <p className="mt-2.5 text-sm text-rail-soft">Direct connection, no relay: each side can see the other's internet address.</p>}
        {video && !mine && <p className="mt-2.5 text-sm text-rail-soft">Your camera is missing, blocked or used by another app. {name} can hear you, not see you.</p>}
        {line && !over && <p className="mt-3 rounded-md bg-white/8 p-3 text-sm text-rail-soft">The office phone rings first, then {name}'s. Both of you see only the office's number. Hang up the phone to end the call.</p>}
        {phone && !line && call.phase === 'ringing' && (
          <div className="mt-3 rounded-md bg-white/8 p-3 text-sm text-rail-soft">
            <p>No real number is dialled. Answer on the sample phone{demo ? ', or here.' : '.'}</p>
            {demo && <Button size="sm" className="mt-2.5" onClick={onAnswer}>Pick up as {name}</Button>}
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
            {(call.kind === 'video' && (mine || !streams)) && <IconButton label={hidden ? 'Turn the camera on' : 'Turn the camera off'} aria-pressed={hidden} onClick={onHide} className={cx('size-10', hidden ? 'bg-white text-rail hover:bg-white' : 'bg-white/12 text-white hover:bg-white/20 hover:text-white')}>{hidden ? <VideoCameraSlash size={19} /> : <VideoCamera size={19} />}</IconButton>}
            {mine && onCamera && <IconButton label="Use another camera" onClick={onCamera} className="size-10 bg-white/12 text-white hover:bg-white/20 hover:text-white"><CameraRotate size={19} /></IconButton>}
            <Button kind="danger" className="ml-auto min-h-10" icon={<PhoneDisconnect size={18} weight="fill" aria-hidden />} onClick={onEnd}>{call.phase === 'connected' ? 'End call' : line ? 'Close' : 'Cancel'}</Button>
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
