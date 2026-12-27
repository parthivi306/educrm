import { clockTime, fullDate } from '../shared/time.ts';
import { useOfficeNow } from '../ui/clock.ts';
import { useSession } from './lib/session.tsx';

/**
 * Who is looking, and when, faintly across every screen that shows students. Nobody can
 * stop a photo of a screen, but this one says whose screen it was. The time is the one in the log.
 */
export function Watermark() {
  const { me } = useSession();
  const now = useOfficeNow(20_000);
  return (
    <svg aria-hidden focusable="false" data-testid="watermark" className="pointer-events-none fixed inset-0 z-40 size-full text-ink opacity-[0.04]">
      <defs>
        <pattern id="who-and-when" width="520" height="240" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
          <text x="12" y="65" fontSize="16" fontWeight="600" fill="currentColor">{me.name}, {fullDate(now)}, {clockTime(now)}</text>
          <text x="198" y="185" fontSize="16" fontWeight="600" fill="currentColor">{me.name}, {fullDate(now)}, {clockTime(now)}</text>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#who-and-when)" />
    </svg>
  );
}
