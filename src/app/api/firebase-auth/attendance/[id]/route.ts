import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  AttendanceDalError,
  deleteAttendanceByStaff,
  getAttendanceByIdForCaller,
  updateAttendanceByStaff,
} from "@/lib/firestore-dal";
import {
  ATTENDANCE_STATUSES,
  attendanceIdSchema,
  attendanceRemarksSchema,
  mapAttendanceDalError,
  normalizeAttendanceRemarks,
} from "@/lib/firebase-attendance-schemas";

const putAttendanceSchema = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES),
    remarks: attendanceRemarksSchema,
  })
  .strict();

const patchAttendanceSchema = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES).optional(),
    remarks: attendanceRemarksSchema,
  })
  .strict();

/**
 * GET /api/firebase-auth/attendance/[id]
 * - Unauthenticated: 401.
 * - STUDENT: own record only (`404` otherwise).
 * - FACULTY: authorized classes only (`404` otherwise).
 * - ADMIN: any record.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, {
      allowedRoles: ["ADMIN", "FACULTY", "STUDENT"],
    });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { id: rawId } = await context.params;
    const parsedId = attendanceIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid attendance ID" },
        { status: 400 }
      );
    }

    const record = await getAttendanceByIdForCaller({
      attendanceId: parsedId.data,
      callerRole: authResult.session.role,
      callerUid: authResult.session.uid,
    });

    return NextResponse.json({ success: true, data: record });
  } catch (err) {
    if (err instanceof AttendanceDalError) return mapAttendanceDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load attendance record" },
      { status: 500 }
    );
  }
}

async function handleAttendanceUpdate(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
  mode: "PUT" | "PATCH"
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { id: rawId } = await context.params;
    const parsedId = attendanceIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid attendance ID" },
        { status: 400 }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 8_192);
    const parsedBody =
      mode === "PUT"
        ? putAttendanceSchema.safeParse(rawBody)
        : patchAttendanceSchema.safeParse(rawBody);

    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid attendance update fields",
        },
        { status: 400 }
      );
    }

    if (mode === "PATCH" && Object.keys(parsedBody.data).length === 0) {
      return NextResponse.json(
        { success: false, error: "At least one updatable field must be provided" },
        { status: 400 }
      );
    }

    const updated = await updateAttendanceByStaff({
      attendanceId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
      patch: {
        status: parsedBody.data.status,
        remarks: normalizeAttendanceRemarks(parsedBody.data.remarks),
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof AttendanceDalError) return mapAttendanceDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to update attendance record" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleAttendanceUpdate(req, context, "PUT");
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleAttendanceUpdate(req, context, "PATCH");
}

/**
 * DELETE /api/firebase-auth/attendance/[id]
 * - ADMIN: delete any attendance record.
 * - FACULTY: delete only within authorized classes where `markedByUid === session.uid`.
 * - STUDENT: 403 Forbidden.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { id: rawId } = await context.params;
    const parsedId = attendanceIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid attendance ID" },
        { status: 400 }
      );
    }

    await deleteAttendanceByStaff({
      attendanceId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
    });

    return NextResponse.json({
      success: true,
      message: "Attendance record deleted successfully",
    });
  } catch (err) {
    if (err instanceof AttendanceDalError) return mapAttendanceDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to delete attendance record" },
      { status: 500 }
    );
  }
}
