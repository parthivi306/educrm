/** The browser side of a call, shared by the staff and student pages. */
export interface IcePlan {
  servers: RTCIceServer[];
  policy: RTCIceTransportPolicy;
}
export interface Media {
  peer: RTCPeerConnection;
  local: MediaStream;
  remote: MediaStream;
  stop: () => void;
}

/** Why a call has no sound. It is never about the camera, because a call goes on without one. */
export function micProblem(error: unknown): 'micBlocked' | 'micMissing' | 'micBusy' | null {
  const name = (error as { name?: string })?.name;
  return name === 'NotAllowedError' ? 'micBlocked' : name === 'NotFoundError' ? 'micMissing' : name === 'NotReadableError' ? 'micBusy' : null;
}

const DEVICES = { audio: { echoCancellation: true, noiseSuppression: true }, video: { width: { ideal: 960 }, facingMode: 'user' } };
/** Many office computers have no camera, and a meeting app may be holding it. The call then goes on with sound, and still shows the other side. */
async function capture(video: boolean): Promise<MediaStream> {
  if (video) {
    try {
      return await navigator.mediaDevices.getUserMedia(DEVICES);
    } catch {
      // The browser doesn't say which of the two failed. If sound alone works, it was the camera.
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: DEVICES.audio });
}
/** A headset or a camera can be unplugged, or taken by another app, in the middle of a call. It is opened again as soon as the browser can. */
function keepOpen(peer: RTCPeerConnection, local: MediaStream): void {
  const over = () => peer.connectionState === 'closed';
  const watch = (sender: RTCRtpSender, track: MediaStreamTrack) => { track.onended = () => void reopen(sender, track); };
  const reopen = async (sender: RTCRtpSender, lost: MediaStreamTrack) => {
    lost.onended = null;
    local.removeTrack(lost);
    const kind = lost.kind as keyof typeof DEVICES;
    for (; !over(); await new Promise((next) => setTimeout(next, 1500))) {
      try {
        const [again] = (await navigator.mediaDevices.getUserMedia({ [kind]: DEVICES[kind] })).getTracks();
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
      }
    }
  };
  for (const sender of peer.getSenders()) if (sender.track) watch(sender, sender.track);
}
export const hasPicture = (stream: MediaStream) => stream.getVideoTracks().length > 0;

export async function openMedia(plan: IcePlan, video: boolean, side: 'offer' | 'answer', onState: (state: RTCPeerConnectionState) => void): Promise<Media> {
  if (!navigator.mediaDevices) throw new Error('Calls need a secure (https) page.');
  const local = await capture(video);
  const peer = new RTCPeerConnection({ iceServers: plan.servers, iceTransportPolicy: plan.policy, bundlePolicy: 'max-bundle' });
  const remote = new MediaStream();
  for (const track of local.getTracks()) peer.addTrack(track, local);
  keepOpen(peer, local);
  // Whoever calls decides what the call can carry, so a caller without a camera has to ask for the other side's picture.
  if (video && side === 'offer' && !hasPicture(local)) peer.addTransceiver('video', { direction: 'recvonly' });
  peer.ontrack = (e) => remote.addTrack(e.track);
  peer.onconnectionstatechange = () => onState(peer.connectionState);
  return {
    peer, local, remote,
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
