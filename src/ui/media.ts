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

export function mediaProblem(error: unknown): string {
  const name = (error as { name?: string })?.name;
  if (name === 'NotAllowedError') return 'The microphone or camera is blocked. Allow it from the address bar, then try again.';
  if (name === 'NotFoundError') return 'No microphone or camera was found on this device.';
  if (name === 'NotReadableError') return 'Another app is using the microphone or camera. Close it, then try again.';
  return error instanceof Error && error.message ? error.message : 'The call could not start. Please try again.';
}

export async function openMedia(plan: IcePlan, video: boolean, onState: (state: RTCPeerConnectionState) => void): Promise<Media> {
  if (!navigator.mediaDevices) throw new Error('Calls need a secure (https) page.');
  const local = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { width: { ideal: 960 }, facingMode: 'user' } : false });
  const peer = new RTCPeerConnection({ iceServers: plan.servers, iceTransportPolicy: plan.policy, bundlePolicy: 'max-bundle' });
  const remote = new MediaStream();
  for (const track of local.getTracks()) peer.addTrack(track, local);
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
