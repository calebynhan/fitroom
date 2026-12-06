export function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M7 4 L13 10 L7 16" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export function BackArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export function Plus() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 4 V16 M4 10 H16" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function Tick() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 10.5 L8.5 15 L16 6" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function Cross({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 5 L15 15 M15 5 L5 15" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

export function Hanger() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 3 a2 2 0 1 1 2 2 c-1 0 -2 .6 -2 1.6 V8 L2 14 h16 L10 8" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export function Camera() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 8 h3 l2 -3 h6 l2 3 h3 v11 H4 Z" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <circle cx="12" cy="13" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}
