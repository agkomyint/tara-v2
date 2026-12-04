import type { Metadata } from "next";
import { Suspense } from "react";

import { BookingPicker } from "@/components/booking/booking-picker";
import { WorkspacePage } from "@/components/workspace/workspace-page";

export const metadata: Metadata = { title: "Book a time", robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  return (
    <WorkspacePage title="Book a time">
      <div className="mx-auto w-full max-w-3xl space-y-6 px-4 pt-4 pb-10 sm:px-6">
        <Suspense>
          <BookingPicker handle={handle} />
        </Suspense>
      </div>
    </WorkspacePage>
  );
}
