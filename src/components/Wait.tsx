/** Stands in for a text that is still loading, in the size of a typical one, so nothing moves when it arrives. */
export function Wait({ children }: { children: string }) {
  return (
    <span className="skeleton wait" aria-hidden="true">
      {children}
    </span>
  );
}
