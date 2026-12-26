/** The name of this server, after its mark: three blocks, the last one just set off. */
export function LogoType({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 176 28" xmlns="http://www.w3.org/2000/svg" className={className} role="img" aria-label="trigger-on-blok">
      <Mark />
      <text x="35" y="19.5" fill="currentColor" fontSize="16.5" fontWeight="600" letterSpacing="-0.2" fontFamily="inherit">
        trigger-on-blok
      </text>
    </svg>
  );
}

function Mark() {
  return (
    <>
      <rect x="0" y="15" width="12" height="12" rx="2.5" fill="#6366F1" />
      <rect x="14" y="15" width="12" height="12" rx="2.5" fill="#6366F1" fillOpacity="0.55" />
      <rect x="14" y="1" width="12" height="12" rx="2.5" fill="#F59E0B" />
    </>
  );
}
