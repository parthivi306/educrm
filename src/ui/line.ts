export type LineState = 'live' | 'connecting' | 'paused';

const BEAT = 15_000;
const ANSWER = 8_000;
/** The server repeats what a page missed while its line was opening, a few seconds back. After that the page reads again. */
const SLOW = 4_000;

/**
 * One live connection that heals itself. A dead line is noticed by a missing answer, or by the
 * browser going offline, instead of waiting for the network to give up on it minutes later.
 * The platform answers "ping" on its own, so keeping a screen open costs nothing.
 */
export function holdLine(line: {
  /** Asks for a one-use ticket and returns the address to connect to. */
  address: () => Promise<string>;
  /** "missed" means something may have changed that nobody will repeat. */
  onOpen: (missed: boolean) => void;
  onMessage: (text: string) => void;
  onState: (state: LineState) => void;
  /** Return true when the refusal is final, for example a session that has ended. */
  isFinal?: (error: unknown) => boolean;
}): () => void {
  let socket: WebSocket | null = null;
  let stopped = false;
  let asking = false;
  let heard = true;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const began = Date.now();

  const later = () => {
    if (stopped) return;
    line.onState(tries > 1 ? 'paused' : 'connecting');
    clearTimeout(timer);
    timer = setTimeout(() => void connect(), Math.min(15_000, 600 * 2 ** tries++) * (0.7 + Math.random() * 0.6));
  };
  const drop = () => {
    const old = socket;
    socket = null;
    old?.close();
    later();
  };
  const connect = async () => {
    if (stopped || asking || socket) return;
    asking = true;
    try {
      const ws = new WebSocket(await line.address());
      if (stopped) return ws.close();
      socket = ws;
      ws.onopen = () => {
        const missed = tries > 0 || Date.now() - began > SLOW;
        tries = 0;
        heard = true;
        line.onState('live');
        line.onOpen(missed);
      };
      ws.onmessage = (e) => {
        heard = true;
        if (e.data !== 'pong') line.onMessage(String(e.data));
      };
      ws.onclose = () => {
        if (socket === ws) drop();
      };
    } catch (error) {
      if (!stopped && !line.isFinal?.(error)) later();
    } finally {
      asking = false;
    }
  };
  const wake = () => {
    if (stopped || socket?.readyState === 1) return;
    clearTimeout(timer);
    tries = Math.min(tries, 1);
    void connect();
  };
  const check = () => {
    const ws = socket;
    if (ws?.readyState !== 1) return;
    heard = false;
    ws.send('ping');
    setTimeout(() => {
      if (socket === ws && !heard) drop();
    }, ANSWER);
  };
  const lost = () => {
    tries = Math.max(tries, 2);
    drop();
  };
  // A laptop that slept checks its line as soon as somebody looks at the screen.
  const looked = () => document.visibilityState === 'visible' && (socket ? check() : wake());

  const beat = setInterval(check, BEAT);
  addEventListener('online', wake);
  addEventListener('offline', lost);
  document.addEventListener('visibilitychange', looked);
  line.onState('connecting');
  void connect();
  return () => {
    stopped = true;
    clearInterval(beat);
    clearTimeout(timer);
    removeEventListener('online', wake);
    removeEventListener('offline', lost);
    document.removeEventListener('visibilitychange', looked);
    const open = socket;
    socket = null;
    open?.close(1000);
  };
}

export const socketAddress = (path: string, workspace: string, ticket: string) =>
  `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}?w=${encodeURIComponent(workspace)}&t=${encodeURIComponent(ticket)}`;
