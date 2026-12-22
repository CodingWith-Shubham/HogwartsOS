/** The line-art logo only works large (see AuthShell), so small spaces use the name. */
export function Brand({ compact = false }: { compact?: boolean }) {
  return <span className="text-base font-semibold tracking-[-0.01em]">{compact ? 'H' : 'Hogwarts Media'}</span>;
}
