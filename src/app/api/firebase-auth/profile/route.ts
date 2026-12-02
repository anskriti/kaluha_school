import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  clearFirebaseSessionCookie,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  AccountRegistrationError,
  AdminTransitionError,
  getDocById,
  updateFacultyPrivateContactProfile,
} from "@/lib/firestore-dal";
import { COLLECTIONS, type UserDoc } from "@/types/firestore.types";

/**
 * GET /api/firebase-auth/profile
 * - Approved, active ADMIN, FACULTY, or STUDENT only.
 * - Returns safe self-profile fields (omits authEmail and OTP internals).
 */
export async function GET(req: Request) {
  try {
    const authResult = await authorizeApiRequest(req, {
      allowedRoles: ["ADMIN", "FACULTY", "STUDENT"],
    });
    if (authResult.errorResponse) return authResult.errorResponse;
    const { session } = authResult;

    const user = await getDocById<UserDoc>(COLLECTIONS.USERS, session.uid);
    if (!user || user.approvalStatus !== "APPROVED" || user.accountStatus !== "ACTIVE") {
      return NextResponse.json(
        { success: false, error: "Account is not authorized" },
        { status: 403 }
      );
    }

    return NextResponse.json({
      success: true,
      data: {
        uid: user.uid,
        username: user.username,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        phone: user.mobile,
        role: user.role,
        approvalStatus: user.approvalStatus,
        accountStatus: user.accountStatus,
        className: user.className ?? null,
        fatherName: user.fatherName ?? null,
        rollNumber: user.rollNumber ?? null,
        dob: user.dob ?? null,
        directoryId: user.directoryId ?? null,
        employeeId: user.employeeId ?? null,
        assignedClasses: Array.isArray(user.assignedClasses) ? user.assignedClasses : [],
      },
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Failed to load profile" },
      { status: 500 }
    );
  }
}

const facultyProfilePatchSchema = z
  .object({
    email: z.string().trim().email("Invalid email address").max(254).optional(),
    mobile: z
      .string()
      .trim()
      .regex(/^[0-9]{10}$/, "Mobile number must be exactly 10 digits")
      .optional(),
    phone: z
      .string()
      .trim()
      .regex(/^[0-9]{10}$/, "Phone number must be exactly 10 digits")
      .optional(),
  })
  .strict();

export async function PATCH(req: Request) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;
    const { session } = authResult;

    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsed = facultyProfilePatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid or disallowed profile update fields",
        },
        { status: 400 }
      );
    }

    const nextMobile = parsed.data.mobile ?? parsed.data.phone;
    if (parsed.data.email === undefined && nextMobile === undefined) {
      return NextResponse.json(
        { success: false, error: "At least one updatable field (email or mobile) is required" },
        { status: 400 }
      );
    }

    const updated = await updateFacultyPrivateContactProfile({
      uid: session.uid,
      email: parsed.data.email,
      mobile: nextMobile,
    });

    if (updated.emailChanged && !updated.revocationSucceeded) {
      const res = NextResponse.json(
        {
          success: false,
          error:
            "Email was updated, but session revocation could not be confirmed. Please sign in again.",
        },
        { status: 500 }
      );
      clearFirebaseSessionCookie(res);
      return res;
    }

    const res = NextResponse.json({
      success: true,
      message: updated.emailChanged
        ? "Profile updated successfully. Because your email changed, please sign in again."
        : "Private profile updated successfully",
      data: {
        email: updated.email,
        mobile: updated.mobile,
      },
    });
    if (updated.emailChanged) {
      clearFirebaseSessionCookie(res);
    }
    return res;
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.status }
      );
    }
    if (err instanceof AccountRegistrationError) {
      const status = err.code === "CONFLICT" ? 409 : 400;
      return NextResponse.json(
        { success: false, error: err.message },
        { status }
      );
    }
    if (err instanceof AdminTransitionError) {
      const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
      return NextResponse.json(
        { success: false, error: err.message },
        { status }
      );
    }
    return NextResponse.json(
      { success: false, error: "Profile update failed" },
      { status: 500 }
    );
  }
}
