import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdLine, type LineState } from '../../src/ui/line.ts';

/** A socket whose other end we play by hand. */
class FakeSocket {
  static made: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (e: { data: string }) => void;
  constructor(public address: string) {
    FakeSocket.made.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
  }
}
const heard = new EventTarget();
let states: LineState[];
let stop: () => void;
let messages: string[];
let missed: boolean[];
const start = (address = async () => 'wss://office.test') => {
  states = [];
  messages = [];
  missed = [];
  stop = holdLine({ address, onOpen: (m) => missed.push(m), onMessage: (m) => messages.push(m), onState: (s) => states.push(s), isFinal: (e) => (e as Error).message === 'over' });
  return vi.advanceTimersByTimeAsync(0);
};
const last = () => FakeSocket.made.at(-1)!;

describe('the live line', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.made = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('addEventListener', heard.addEventListener.bind(heard));
    vi.stubGlobal('removeEventListener', heard.removeEventListener.bind(heard));
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('stays live while the other end answers', async () => {
    await start();
    last().open();
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(15_000);
      last().onmessage?.({ data: 'pong' });
    }
    expect(FakeSocket.made).toHaveLength(1);
    expect(states.at(-1)).toBe('live');
    expect(messages).toEqual([]);
    expect(missed).toEqual([false]);
  });
  it('has the page read its data again after a line that was slow to open, or lost', async () => {
    await start();
    await vi.advanceTimersByTimeAsync(4_500);
    last().open();
    expect(missed).toEqual([true]);
    last().onclose?.();
    await vi.advanceTimersByTimeAsync(2_000);
    last().open();
    expect(missed).toEqual([true, true]);
  });
  it('notices a line that went quiet and connects again', async () => {
    await start();
    last().open();
    await vi.advanceTimersByTimeAsync(15_000 + 8_000);
    expect(states.at(-1)).toBe('connecting');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeSocket.made).toHaveLength(2);
    last().open();
    expect(states.at(-1)).toBe('live');
  });
  it('says so at once when the computer goes offline, and comes straight back', async () => {
    await start();
    last().open();
    heard.dispatchEvent(new Event('offline'));
    expect(states.at(-1)).toBe('paused');
    heard.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    last().open();
    expect(states.at(-1)).toBe('live');
    expect(FakeSocket.made).toHaveLength(2);
  });
  it('never opens two lines at once', async () => {
    let answer = (_: string) => undefined as void;
    await start(() => new Promise<string>((r) => { answer = r; }));
    heard.dispatchEvent(new Event('online'));
    heard.dispatchEvent(new Event('online'));
    answer('wss://office.test');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(FakeSocket.made).toHaveLength(1);
  });
  it('waits longer each time, and never more than about twenty seconds', async () => {
    const asked: number[] = [];
    await start(async () => {
      asked.push(Date.now());
      throw new Error('away');
    });
    await vi.advanceTimersByTimeAsync(180_000);
    const gaps = asked.slice(1).map((t, i) => t - asked[i]!);
    expect(gaps[0]).toBeLessThan(1_000);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(19_500);
    expect(states.at(-1)).toBe('paused');
  });
  it('stops asking once the session is over', async () => {
    let asked = 0;
    await start(async () => {
      asked++;
      throw new Error('over');
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(asked).toBe(1);
  });
});
