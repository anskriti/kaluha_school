import { NextResponse } from "next/server";
import {
  FirebaseAuthGuardError,
  requireFirebaseSessionCookie,
  toSafeFirebaseUserProfile,
} from "@/lib/firebase-auth-server";

export async function POST(req: Request) {
  try {
    const session = await requireFirebaseSessionCookie(req);
    return NextResponse.json({
      success: true,
      user: toSafeFirebaseUserProfile(session),
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Session verification failed" },
      { status: 500 }
    );
  }
}
