/** The browser side of a call, shared by the staff and student pages. */
export interface IcePlan {
  servers: RTCIceServer[];
  policy: RTCIceTransportPolicy;
}
export interface Media {
  peer: RTCPeerConnection;
  local: MediaStream;
  remote: MediaStream;
  /** Goes on with the next camera of this computer. Gives its name, or null when no other one opens. */
  nextCamera: () => Promise<string | null>;
  stop: () => void;
}

/** Why a call has no sound. It is never about the camera, because a call goes on without one. */
export function micProblem(error: unknown): 'micBlocked' | 'micMissing' | 'micBusy' | null {
  const name = (error as { name?: string })?.name;
  return name === 'NotAllowedError' ? 'micBlocked' : name === 'NotFoundError' ? 'micMissing' : name === 'NotReadableError' ? 'micBusy' : null;
}

const DEVICES = { audio: { echoCancellation: true, noiseSuppression: true }, video: { width: { ideal: 960 }, facingMode: 'user' } };
type Kind = keyof typeof DEVICES;
/** Windows offers a phone as a webcam, meeting apps add pictures of their own, and the infrared camera is for signing in. None of them shows a face. */
const NO_FACE = /virtual|phone|link to windows|\bobs\b|snap camera|spitcamera|droidcam|infrared|\bIR\b/i;
/** A camera that shows a face, when the one in use does not. */
export const faceCamera = <C extends { label: string }>(all: C[], inUse: string): C | null => (NO_FACE.test(inUse) ? (all.find((c) => c.label && !NO_FACE.test(c.label)) ?? null) : null);

/** The camera this page settled on. The next call starts with it. */
let lens: string | null = null;
const open = (...kinds: Kind[]) =>
  navigator.mediaDevices.getUserMedia(Object.fromEntries(kinds.map((k) => [k, k === 'video' && lens ? { width: DEVICES.video.width, deviceId: { exact: lens } } : DEVICES[k]])));
export const cameras = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
async function openCamera(id: string): Promise<MediaStreamTrack> {
  const before = lens;
  lens = id;
  try {
    return (await open('video')).getVideoTracks()[0]!;
  } catch (e) {
    lens = before;
    throw e;
  }
}
/** The browser picks a camera by itself, and tells its name only once it is open. */
async function showFace(stream: MediaStream): Promise<MediaStream> {
  const [shown] = stream.getVideoTracks();
  const better = shown && faceCamera(await cameras(), shown.label);
  if (!shown || !better) return stream;
  try {
    const track = await openCamera(better.deviceId);
    stream.removeTrack(shown);
    shown.stop();
    stream.addTrack(track);
  } catch {
    // Another app holds it. A strange picture is better than none.
  }
  return stream;
}

/** Many office computers have no camera, and a meeting app may be holding it. The call then goes on with sound, and still shows the other side. */
async function capture(video: boolean): Promise<MediaStream> {
  if (video) {
    try {
      return await showFace(await open('audio', 'video'));
    } catch (e) {
      // The camera of the last call was unplugged, so any other one will do.
      if (lens && (e as Error).name === 'OverconstrainedError') {
        lens = null;
        return capture(video);
      }
      // The browser doesn't say which of the two failed. If sound alone works, it was the camera.
    }
  }
  return open('audio');
}
/** A headset or a camera can be unplugged, or taken by another app, in the middle of a call. It is opened again as soon as the browser can.
 *  Returns how to go on with another camera or microphone on purpose. */
function keepOpen(peer: RTCPeerConnection, local: MediaStream): (next: MediaStreamTrack) => Promise<void> {
  const over = () => peer.connectionState === 'closed';
  const watch = (sender: RTCRtpSender, track: MediaStreamTrack) => { track.onended = () => void reopen(sender, track); };
  const reopen = async (sender: RTCRtpSender, lost: MediaStreamTrack) => {
    lost.onended = null;
    local.removeTrack(lost);
    const kind = lost.kind as Kind;
    for (; !over(); await new Promise((next) => setTimeout(next, 1500))) {
      try {
        const [again] = (await open(kind)).getTracks();
        if (!again) continue;
        if (over()) return again.stop();
        again.enabled = lost.enabled;
        // Part of the call from here on, so hanging up closes it too.
        local.addTrack(again);
        watch(sender, again);
        return void sender.replaceTrack(again).catch(() => undefined);
      } catch (e) {
        // Blocked on purpose. Asking over and over would only be a nuisance.
        if ((e as Error).name === 'NotAllowedError') return;
        if ((e as Error).name === 'OverconstrainedError') lens = null;
      }
    }
  };
  for (const sender of peer.getSenders()) if (sender.track) watch(sender, sender.track);
  return async (next) => {
    const sender = peer.getSenders().find((s) => s.track?.kind === next.kind);
    const old = sender?.track;
    if (!sender || !old || over()) return next.stop();
    next.enabled = old.enabled;
    old.onended = null;
    local.removeTrack(old);
    old.stop();
    local.addTrack(next);
    watch(sender, next);
    await sender.replaceTrack(next);
  };
}
export const hasPicture = (stream: MediaStream) => stream.getVideoTracks().length > 0;

export async function openMedia(plan: IcePlan, video: boolean, side: 'offer' | 'answer', onState: (state: RTCPeerConnectionState) => void): Promise<Media> {
  if (!navigator.mediaDevices) throw new Error('Calls need a secure (https) page.');
  const local = await capture(video);
  const peer = new RTCPeerConnection({ iceServers: plan.servers, iceTransportPolicy: plan.policy, bundlePolicy: 'max-bundle' });
  const remote = new MediaStream();
  for (const track of local.getTracks()) peer.addTrack(track, local);
  const goOnWith = keepOpen(peer, local);
  // Whoever calls decides what the call can carry, so a caller without a camera has to ask for the other side's picture.
  if (video && side === 'offer' && !hasPicture(local)) peer.addTransceiver('video', { direction: 'recvonly' });
  peer.ontrack = (e) => remote.addTrack(e.track);
  peer.onconnectionstatechange = () => onState(peer.connectionState);
  return {
    peer, local, remote,
    nextCamera: async () => {
      const inUse = local.getVideoTracks()[0]?.getSettings().deviceId;
      const all = await cameras();
      const at = all.findIndex((c) => c.deviceId === inUse);
      for (const c of [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))]) {
        try {
          await goOnWith(await openCamera(c.deviceId));
          return c.label;
        } catch {
          // Taken by another app, or only a name. On to the next one.
        }
      }
      return null;
    },
    stop: () => {
      peer.onconnectionstatechange = null;
      for (const track of local.getTracks()) track.stop();
      peer.close();
    },
  };
}

/** Waits until every network path is known, so one message each way is enough. */
export async function describe(peer: RTCPeerConnection, make: 'offer' | 'answer'): Promise<string> {
  await peer.setLocalDescription(make === 'offer' ? await peer.createOffer() : await peer.createAnswer());
  if (peer.iceGatheringState !== 'complete')
    await new Promise<void>((done) => {
      const timer = setTimeout(done, 4000);
      peer.addEventListener('icegatheringstatechange', () => {
        if (peer.iceGatheringState === 'complete') { clearTimeout(timer); done(); }
      });
    });
  return peer.localDescription!.sdp;
}

/** True once sound or picture is really arriving, not merely promised. */
export async function mediaFlows(peer: RTCPeerConnection): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    let bytes = 0;
    (await peer.getStats()).forEach((s: { type: string; bytesReceived?: number }) => { if (s.type === 'inbound-rtp') bytes += s.bytesReceived ?? 0; });
    if (bytes > 0) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}
