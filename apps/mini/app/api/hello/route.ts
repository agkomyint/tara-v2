import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({ ok: true, app: "mini", time: new Date().toISOString() });
}
