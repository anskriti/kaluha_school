import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  assignFacultyClassesByAdmin,
  AttendanceDalError,
  normalizeClassName,
} from "@/lib/firestore-dal";
import {
  attendanceClassSchema,
  mapAttendanceDalError,
} from "@/lib/firebase-attendance-schemas";

const uidParamSchema = z
  .string()
  .trim()
  .min(1, "User ID is required")
  .max(128, "Invalid user ID")
  .regex(/^[a-zA-Z0-9:_-]+$/, "Invalid UID format");

const assignClassesBodySchema = z
  .object({
    assignedClasses: z
      .array(attendanceClassSchema)
      .max(6, "At most 6 classes (V-X) may be assigned")
      .refine((classes) => {
        const normalized = classes.map((c) => normalizeClassName(c));
        return new Set(normalized).size === normalized.length;
      }, "Duplicate classes are not allowed in assignedClasses"),
  })
  .strict();

async function handleAssignClasses(
  req: NextRequest,
  context: { params: Promise<{ uid: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { uid: rawUid } = await context.params;
    const parsedUid = uidParamSchema.safeParse(rawUid);
    if (!parsedUid.success) {
      return NextResponse.json(
        { success: false, error: "Invalid user ID" },
        { status: 400 }
      );
    }

    if (parsedUid.data === authResult.session.uid) {
      return NextResponse.json(
        {
          success: false,
          error: "Administrators cannot modify their own class assignments",
        },
        { status: 403 }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsedBody = assignClassesBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid class assignment payload",
        },
        { status: 400 }
      );
    }

    const updated = await assignFacultyClassesByAdmin({
      adminUid: authResult.session.uid,
      targetUid: parsedUid.data,
      assignedClasses: parsedBody.data.assignedClasses,
    });

    return NextResponse.json({
      success: true,
      data: updated,
    });
  } catch (err) {
    if (err instanceof AttendanceDalError) return mapAttendanceDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to assign faculty classes" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/firebase-auth/admin/users/[uid]/classes
 * - Admin-only assignment/update of `assignedClasses` on an approved, active FACULTY account.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ uid: string }> }
) {
  return handleAssignClasses(req, context);
}

/**
 * PUT /api/firebase-auth/admin/users/[uid]/classes
 * - Admin-only assignment/update of `assignedClasses` on an approved, active FACULTY account.
 */
export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ uid: string }> }
) {
  return handleAssignClasses(req, context);
}
