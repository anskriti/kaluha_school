import { NextResponse } from "next/server";
import { clearFirebaseSessionCookie } from "@/lib/firebase-auth-server";

export async function POST() {
  const res = NextResponse.json({
    success: true,
    message: "Logged out successfully",
  });
  clearFirebaseSessionCookie(res);
  return res;
}
