import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminAuth } from "@/lib/firebase-admin";
import {
  FIREBASE_SESSION_MAX_AGE_SECONDS,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
  setFirebaseSessionCookie,
  signInWithFirebasePasswordRest,
  toSafeFirebaseUserProfile,
} from "@/lib/firebase-auth-server";
import { getDocById, resolveLoginIdentity } from "@/lib/firestore-dal";
import { COLLECTIONS, type UserDoc } from "@/types/firestore.types";

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254).optional(),
  username: z.string().trim().min(1).max(254).optional(),
  email: z.string().trim().min(1).max(254).optional(),
  usernameOrEmail: z.string().trim().min(1).max(254).optional(),
  password: z.string().min(1).max(128),
});

export async function POST(req: Request) {
  try {
    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsed = loginSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Username/email and password are required" },
        { status: 400 }
      );
    }

    const identifier =
      parsed.data.identifier ||
      parsed.data.usernameOrEmail ||
      parsed.data.username ||
      parsed.data.email ||
      "";

    if (!identifier.trim()) {
      return NextResponse.json(
        { success: false, error: "Username/email and password are required" },
        { status: 400 }
      );
    }

    const identity = await resolveLoginIdentity(identifier);
    if (!identity) {
      return NextResponse.json(
        { success: false, error: "Invalid credentials" },
        { status: 401 }
      );
    }

    let idToken: string;
    try {
      const signInResult = await signInWithFirebasePasswordRest(
        identity.authEmail,
        parsed.data.password
      );
      idToken = signInResult.idToken;
    } catch (err) {
      if (err instanceof FirebaseAuthGuardError && (err.status === 401 || err.status === 403)) {
        // Return identical generic 401 so pre-auth callers cannot enumerate disabled accounts.
        return NextResponse.json(
          { success: false, error: "Invalid credentials" },
          { status: 401 }
        );
      }
      throw err;
    }

    const auth = getAdminAuth();
    const decoded = await auth.verifyIdToken(idToken, true);
    const user = await getDocById<UserDoc>(COLLECTIONS.USERS, decoded.uid);

    if (!user) {
      return NextResponse.json(
        { success: false, error: "Account is not authorized" },
        { status: 403 }
      );
    }

    if (user.accountStatus === "DISABLED" || user.accountStatus !== "ACTIVE") {
      return NextResponse.json(
        { success: false, error: "Account access is disabled or unavailable" },
        { status: 403 }
      );
    }

    if (user.approvalStatus === "REJECTED") {
      return NextResponse.json(
        { success: false, error: "Your registration application was rejected" },
        { status: 403 }
      );
    }

    if (user.approvalStatus !== "APPROVED") {
      return NextResponse.json(
        { success: false, error: "Your account is awaiting administrator approval" },
        { status: 403 }
      );
    }

    if (!user.verified) {
      return NextResponse.json(
        { success: false, error: "Please complete OTP verification before signing in" },
        { status: 403 }
      );
    }

    const sessionCookie = await auth.createSessionCookie(idToken, {
      expiresIn: FIREBASE_SESSION_MAX_AGE_SECONDS * 1000,
    });

    const res = NextResponse.json({
      success: true,
      user: toSafeFirebaseUserProfile(user),
    });
    setFirebaseSessionCookie(res, sessionCookie);
    return res;
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Authentication failed" },
      { status: 500 }
    );
  }
}
