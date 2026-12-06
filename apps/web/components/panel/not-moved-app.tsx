import { Button } from "@/components/ui/button";

/** An Orbit app that has not been rebuilt in v2 yet: it says so and links to where it still works. */
export function NotMovedApp({ path }: { path: string }) {
  return <div className="space-y-3 p-4">
    <p className="text-sm text-muted-foreground">Not moved to v2 yet. It still works in the current TaraSpace.</p>
    <Button variant="outline" nativeButton={false} render={<a href={`https://www.taraspace.space${path}`} target="_blank" rel="noreferrer noopener" />}>Open in TaraSpace</Button>
  </div>;
}
