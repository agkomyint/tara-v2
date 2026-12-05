/** Orbit's empty frame, shown only until the real panel can be drawn. CSS hides it unless Orbit was left open. */
export function OrbitPlaceholder() {
  return <div className="orbit-boot shrink-0 flex-col border-border bg-background" aria-hidden="true">
    <div className="h-10 shrink-0 border-b border-border" />
  </div>;
}
