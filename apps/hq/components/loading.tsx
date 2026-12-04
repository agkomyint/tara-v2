import { Button, Notice } from "@/components/ui";

export function Loading({ error, retry }: { error?: string; retry: () => void }) {
  if (!error) return <p className="py-12 text-center text-xs text-muted-foreground">Loading…</p>;
  return (
    <div className="grid justify-items-center gap-3 py-12">
      <Notice>{error}</Notice>
      <Button variant="outline" size="sm" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}
