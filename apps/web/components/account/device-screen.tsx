"use client";

import { DeviceForm } from "./device-form";
import { SignedIn } from "./signed-in";

export function DeviceScreen({ code }: { code: string }) {
  return <SignedIn>{(user) => <DeviceForm initialCode={code} email={user.email} />}</SignedIn>;
}
