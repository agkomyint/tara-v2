import type { Metadata } from "next";
import { Suspense } from "react";

import { BookingSettings } from "@/components/booking/booking-settings";
import { WorkspacePage } from "@/components/workspace/workspace-page";

export const metadata: Metadata = { title: "Booking", robots: { index: false } };

export default function Page() {
  return (
    <WorkspacePage title="Booking">
      <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pt-4 pb-10 sm:px-6">
        <Suspense>
          <BookingSettings />
        </Suspense>
      </div>
    </WorkspacePage>
  );
}
