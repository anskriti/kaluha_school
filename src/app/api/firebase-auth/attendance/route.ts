import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  AttendanceDalError,
  listAttendanceForCaller,
  upsertAttendanceBatchForCaller,
} from "@/lib/firestore-dal";
import {
  ATTENDANCE_STATUSES,
  attendanceClassSchema,
  attendanceDateSchema,
  attendanceIdSchema,
  attendanceQueryClassSchema,
  attendanceRemarksSchema,
  mapAttendanceDalError,
  normalizeAttendanceRemarks,
} from "@/lib/firebase-attendance-schemas";

const listAttendanceQuerySchema = z.object({
  className: attendanceQueryClassSchema.optional(),
  date: attendanceDateSchema.optional(),
  studentUid: z.string().trim().min(1).max(128).optional(),
  studentId: z.string().trim().min(1).max(64).optional(),
  status: z.enum(ATTENDANCE_STATUSES).optional(),
  markedByUid: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  cursor: attendanceIdSchema.optional(),
});

const batchRecordItemSchema = z
  .object({
    studentUid: z.string().trim().min(1).max(128).optional(),
    studentId: z.string().trim().min(1).max(64).optional(),
    status: z.enum(ATTENDANCE_STATUSES),
    remarks: attendanceRemarksSchema,
  })
  .strict()
  .refine((item) => Boolean(item.studentUid || item.studentId), {
    message: "Each attendance entry must include studentUid or studentId",
  });

const postAttendanceSchema = z
  .object({
    date: attendanceDateSchema,
    className: attendanceClassSchema,
    records: z
      .array(batchRecordItemSchema)
      .min(1, "At least one attendance record is required")
      .max(100, "Cannot mark more than 100 records in a single batch"),
  })
  .strict();

/**
 * GET /api/firebase-auth/attendance
 * - Unauthenticated / PENDING / REJECTED / DISABLED / revoked: rejected (401/403).
 * - STUDENT: own records only (`studentUid === session.uid`); rejects queries for other students/classes.
 * - FACULTY: authorized classes only (`users/{uid}.assignedClasses`).
 * - ADMIN: all classes and filters.
 */
export async function GET(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, {
      allowedRoles: ["ADMIN", "FACULTY", "STUDENT"],
    });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { searchParams } = new URL(req.url);
    const parsedQuery = listAttendanceQuerySchema.safeParse({
      className: searchParams.get("className") ?? undefined,
      date: searchParams.get("date") ?? undefined,
      studentUid: searchParams.get("studentUid") ?? undefined,
      studentId: searchParams.get("studentId") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      markedByUid: searchParams.get("markedByUid") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
      cursor: searchParams.get("cursor") ?? undefined,
    });

    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedQuery.error.issues[0]?.message || "Invalid query parameters",
        },
        { status: 400 }
      );
    }

    const result = await listAttendanceForCaller({
      callerRole: authResult.session.role,
      callerUid: authResult.session.uid,
      callerUsername: authResult.session.username,
      callerClassName: authResult.session.className,
      className: parsedQuery.data.className,
      date: parsedQuery.data.date,
      studentUid: parsedQuery.data.studentUid,
      studentId: parsedQuery.data.studentId,
      status: parsedQuery.data.status,
      markedByUid: parsedQuery.data.markedByUid,
      limit: parsedQuery.data.limit,
      cursorId: parsedQuery.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.records,
      pagination: {
        limit: parsedQuery.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof AttendanceDalError) return mapAttendanceDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load attendance records" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/firebase-auth/attendance
 * - Approved, active ADMIN or FACULTY (within authorized classes) only.
 * - Resolves every student's UID, name, rollNumber, and class membership strictly from Firestore `users`.
 * - Enforces transactional `markedByUid` ownership for FACULTY when updating existing records.
 */
export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const rawBody = await parseJsonBodyWithLimit(req, 65_536);
    const parsedBody = postAttendanceSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid attendance payload",
        },
        { status: 400 }
      );
    }

    const result = await upsertAttendanceBatchForCaller({
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
      callerName: authResult.session.name,
      className: parsedBody.data.className,
      date: parsedBody.data.date,
      records: parsedBody.data.records.map((r) => ({
        studentUid: r.studentUid,
        studentId: r.studentId,
        status: r.status,
        remarks: normalizeAttendanceRemarks(r.remarks) ?? null,
      })),
    });

    return NextResponse.json({
      success: true,
      data: result.records,
      meta: {
        savedCount: result.savedCount,
        className: result.className,
        dateKey: result.dateKey,
      },
    });
  } catch (err) {
    if (err instanceof AttendanceDalError) return mapAttendanceDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to save attendance records" },
      { status: 500 }
    );
  }
}
