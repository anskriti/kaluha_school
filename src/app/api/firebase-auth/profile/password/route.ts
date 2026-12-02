import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminAuth } from "@/lib/firebase-admin";
import {
  authorizeApiRequest,
  clearFirebaseSessionCookie,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
  signInWithFirebasePasswordRest,
} from "@/lib/firebase-auth-server";
import { getDocById } from "@/lib/firestore-dal";
import { COLLECTIONS, type UserDoc } from "@/types/firestore.types";

const passwordChangeSchema = z.object({
  oldPassword: z.string().min(1, "Current password is required").max(128),
  newPassword: z.string().min(8, "New password must be at least 8 characters long").max(128),
});

export async function POST(req: Request) {
  try {
    const authResult = await authorizeApiRequest(req);
    if (authResult.errorResponse) return authResult.errorResponse;
    const { session } = authResult;

    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsed = passwordChangeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid password update payload",
        },
        { status: 400 }
      );
    }

    if (parsed.data.oldPassword === parsed.data.newPassword) {
      return NextResponse.json(
        { success: false, error: "New password must differ from current password" },
        { status: 400 }
      );
    }

    const user = await getDocById<UserDoc>(COLLECTIONS.USERS, session.uid);
    if (
      !user ||
      user.approvalStatus !== "APPROVED" ||
      user.accountStatus !== "ACTIVE"
    ) {
      return NextResponse.json(
        { success: false, error: "Account is not authorized" },
        { status: 403 }
      );
    }

    try {
      const verified = await signInWithFirebasePasswordRest(
        user.authEmail,
        parsed.data.oldPassword
      );
      if (verified.uid !== session.uid) {
        return NextResponse.json(
          { success: false, error: "Current password verification failed" },
          { status: 403 }
        );
      }
    } catch (err) {
      if (err instanceof FirebaseAuthGuardError && err.status === 401) {
        return NextResponse.json(
          { success: false, error: "Incorrect current password" },
          { status: 400 }
        );
      }
      throw err;
    }

    const adminAuth = getAdminAuth();
    await adminAuth.updateUser(session.uid, { password: parsed.data.newPassword });

    let revocationSucceeded = true;
    try {
      await adminAuth.revokeRefreshTokens(session.uid);
    } catch {
      revocationSucceeded = false;
    }

    if (!revocationSucceeded) {
      const res = NextResponse.json(
        {
          success: false,
          error:
            "Password updated, but session revocation could not be confirmed. Please sign in again with your new password.",
        },
        { status: 500 }
      );
      clearFirebaseSessionCookie(res);
      return res;
    }

    const res = NextResponse.json({
      success: true,
      message: "Password updated successfully. Please sign in again with your new password.",
    });
    clearFirebaseSessionCookie(res);
    return res;
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Password update failed" },
      { status: 500 }
    );
  }
}
