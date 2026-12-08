import { AppearanceSection } from "@/components/settings/appearance-section";
import { ScrollArea } from "@/components/ui/scroll-area";

/** Temporary: same section, old-style plain page wrapper. Delete after diagnosing. */
export default function Page() {
  return (
    <div className="mx-auto w-full max-w-3xl p-4">
      <ScrollArea className="h-[85dvh] rounded-xl border border-dashed border-red-500">
        <div className="p-5">
          <AppearanceSection />
        </div>
      </ScrollArea>
    </div>
  );
}
