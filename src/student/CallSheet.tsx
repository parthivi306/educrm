import { Microphone, MicrophoneSlash, Phone, PhoneDisconnect, VideoCamera } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Monogram, cx, useTick } from '../ui/kit.tsx';
import { describe, hasPicture, mediaFlows, micProblem, openMedia, type IcePlan, type Media } from '../ui/media.ts';
import { runningTime } from '../ui/words.ts';
import type { RoomProps } from './Room.tsx';

/** A voice or video call in the student's browser. The microphone opens only after they answer. */
export function CallSheet({ api, session, t, refresh }: RoomProps) {
  const call = session.call;
  const media = useRef<Media | null>(null);
  const answering = useRef<string | null>(null);
  const [streams, setStreams] = useState<{ local: MediaStream; remote: MediaStream } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [since, setSince] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const now = useTick(1000);

  const release = useCallback(() => { media.current?.stop(); media.current = null; answering.current = null; setStreams(null); setSince(null); setMuted(false); }, []);
  const id = call?.id ?? null;
  // The counsellor hung up, or the call ran out of time. On a slow line the next call may be here before this page has heard of it.
  useEffect(() => { if (answering.current !== id) { release(); setProblem(null); } }, [id, release]);
  useEffect(() => release, [release]);
  useEffect(() => { if (call?.state === 'connected') setSince((s) => s ?? Date.now()); }, [call?.state]);

  const end = (failed = false) => { const was = id; release(); if (was) void api.post(`/calls/${was}/end`, { failed }).catch(() => undefined).then(refresh); };
  const answer = async () => {
    if (!call?.offer || answering.current) return;
    answering.current = call.id;
    const over = () => answering.current !== call.id;
    setProblem(null);
    try {
      const plan = await api.post<IcePlan>('/calls/ice');
      const opened = await openMedia(plan, call.kind === 'video', 'answer', (state) => {
        if (over()) return;
        if (state === 'failed') end(true);
        if (state === 'connected') void mediaFlows(opened.peer).then((flows) => (over() ? undefined : flows ? api.post(`/calls/${call.id}/connected`).then(refresh) : end(true))).catch(() => undefined);
      });
      // The call may have ended while the browser was still asking for the microphone.
      if (over()) return opened.stop();
      media.current = opened;
      setStreams({ local: opened.local, remote: opened.remote });
      await opened.peer.setRemoteDescription({ type: 'offer', sdp: call.offer });
      await api.post(`/calls/${call.id}/answer`, { sdp: await describe(opened.peer, 'answer') });
      await refresh();
    } catch (e) {
      if (over()) return;
      release();
      setProblem(t(micProblem(e) ?? 'trouble'));
    }
  };
  if (!call) return null;
  const ringing = call.state === 'ringing' && !streams;
  const video = call.kind === 'video';
  const mine = !!streams && hasPicture(streams.local);
  const theirs = !!streams && hasPicture(streams.remote);
  return (
    <div role="dialog" aria-modal="true" aria-label={t('calling', { name: call.from })} className="fixed inset-0 z-40 flex flex-col bg-rail text-white on-dark">
      {streams && video && <Stream stream={streams.remote} className={cx('absolute inset-0 size-full object-cover', !theirs && 'opacity-0')} />}
      {streams && !video && <Stream stream={streams.remote} audio />}
      {mine && video && <Stream stream={streams.local} muted className="absolute top-5 right-5 h-32 rounded-lg border border-white/30 object-cover" />}
      <div className={cx('relative flex flex-1 flex-col items-center gap-4 px-6', theirs && video ? 'justify-end pb-4' : mine && video ? 'pt-44' : 'pt-20')}>
        {!(theirs && video) && <Monogram name={call.from} size={92} className="bg-white/12 text-white" />}
        <div className={cx('text-center', theirs && video && 'rounded-md bg-rail/80 px-4 py-2')}>
          <p className="text-xl font-[600]">{ringing ? t('calling', { name: call.from }) : call.from}</p>
          <p className="text-rail-soft" role="status">{since ? runningTime((now - since) / 1000) : ringing ? t(video ? 'videoCall' : 'voiceCall') : t('connecting')}</p>
        </div>
        {ringing && call.direct && <p className="max-w-xs text-center text-sm text-rail-soft">{t('directCall')}</p>}
        {since && video && !theirs && <p className="max-w-xs text-center text-sm text-rail-soft">{t('theirCamera', { name: call.from })}</p>}
        {streams && video && !mine && <p className="max-w-xs rounded-md bg-rail/80 px-3 py-2 text-center text-sm text-rail-soft">{t('noCamera', { name: call.from })}</p>}
        {problem && <p className="max-w-xs rounded-md bg-stop-tint px-3.5 py-2.5 text-center text-stop" role="alert">{problem}</p>}
      </div>
      <div className="relative flex justify-center gap-4 px-6 pt-4 pb-12">
        {ringing ? (
          <><Button kind="danger" size="lg" icon={<PhoneDisconnect size={21} weight="fill" aria-hidden />} onClick={() => end()}>{t('reject')}</Button><Button kind="due" size="lg" busy={!call.offer} icon={video ? <VideoCamera size={21} weight="fill" aria-hidden /> : <Phone size={21} weight="fill" aria-hidden />} onClick={() => void answer()}>{t('answer')}</Button></>
        ) : (
          <><Button size="lg" aria-pressed={muted} icon={muted ? <MicrophoneSlash size={20} aria-hidden /> : <Microphone size={20} aria-hidden />} onClick={() => { for (const track of streams?.local.getAudioTracks() ?? []) track.enabled = muted; setMuted(!muted); }}>{t(muted ? 'unmute' : 'mute')}</Button><Button kind="danger" size="lg" icon={<PhoneDisconnect size={21} weight="fill" aria-hidden />} onClick={() => end()}>{t('endCall')}</Button></>
        )}
      </div>
    </div>
  );
}

/** A simulated phone call on the sample phone. No number is involved. */
export function PhoneRinging({ api, session, t, refresh }: RoomProps) {
  const call = session.phoneCall!;
  const now = useTick(1000);
  const [since, setSince] = useState<number | null>(null);
  const on = call.state === 'connected';
  useEffect(() => { if (on) setSince((s) => s ?? Date.now()); }, [on]);
  const tell = (path: string, body: unknown = {}) => void api.post(`/calls/${call.id}/${path}`, body).catch(() => undefined).then(refresh);
  return (
    <section aria-label={t('simulatedCall')} className="flex items-center gap-3 bg-rail px-4 py-3 text-white on-dark">
      <Phone size={24} weight="fill" className={cx('text-marigold', !on && 'animate-pulse-slow')} aria-hidden />
      <div className="min-w-0 flex-1"><b className="block">{t('office')}</b><span className="text-sm text-rail-soft" role="status">{on ? runningTime((now - (since ?? now)) / 1000) : t('simulatedCall')}</span></div>
      <Button kind="danger" size="sm" className="min-h-10" onClick={() => tell('end')}>{t(on ? 'endCall' : 'reject')}</Button>
      {!on && <Button kind="due" size="sm" className="min-h-10" onClick={() => tell('answer', { sdp: null })}>{t('answer')}</Button>}
    </section>
  );
}

function Stream({ stream, muted, audio, className }: { stream: MediaStream; muted?: boolean; audio?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.srcObject = stream; void el.play().catch(() => undefined); } }, [stream]);
  return audio ? <audio ref={ref} autoPlay /> : <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
}
