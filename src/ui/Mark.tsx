/** The product in one drawing: several channels on a single line. */
export function Mark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="#0f5c43" />
      <path d="M9 8v16" stroke="#8fd0b0" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="9" cy="10" r="2.6" fill="#f2b33d" />
      <circle cx="9" cy="22" r="2.6" fill="#fff" />
      <path d="M14.5 10H24M14.5 16h6.5M14.5 22H24" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}
