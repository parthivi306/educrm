import QRCode from 'qrcode';
import { useMemo } from 'react';

/** Drawn as one SVG path, so it stays sharp when projected or shared on a call. */
export function Qr({ value, size = 184, label }: { value: string; size?: number; label: string }) {
  const { path, side } = useMemo(() => {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
    let path = '';
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) path += `M${x} ${y}h1v1h-1z`;
    return { path, side: modules.size };
  }, [value]);
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`-4 -4 ${side + 8} ${side + 8}`} shapeRendering="crispEdges" className="shrink-0 rounded-md border border-line bg-white">
      <path d={path} fill="#10271d" />
    </svg>
  );
}
