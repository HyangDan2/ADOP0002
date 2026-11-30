/**
 * The 白花館 emblem: a five-petal white flower over an ink ring. Drawn as a line
 * mark so it inherits `currentColor` and reads at 18px in the top bar as well as
 * at 96px in the docs view.
 */
export function Emblem({ size = 28 }: { size?: number }) {
  const petals = [0, 72, 144, 216, 288];
  return (
    <svg
      className="emblem"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="HD2Lab 白花館のエンブレム：五枚花弁の白い花"
    >
      <circle cx="16" cy="16" r="14.4" fill="none" stroke="currentColor" strokeWidth="0.9" opacity="0.35" />
      {petals.map((angle) => (
        <ellipse
          key={angle}
          cx="16"
          cy="10.6"
          rx="3.05"
          ry="5.1"
          transform={`rotate(${angle} 16 16)`}
          fill="currentColor"
          fillOpacity="0.13"
          stroke="currentColor"
          strokeWidth="1.05"
        />
      ))}
      <circle cx="16" cy="16" r="2.15" fill="currentColor" />
      <circle cx="16" cy="16" r="0.85" fill="var(--panel, #fff)" />
      <path
        d="M16 24.8c0-2.2.1-4 .3-5.4M16 22.2c1.6-1.3 3-1.9 4.4-2.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}
