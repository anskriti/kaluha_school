import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApiRequest, FirebaseAuthGuardError } from "@/lib/firebase-auth-server";
import { AttendanceDalError, listStudentRosterForCaller } from "@/lib/firestore-dal";
import {
  attendanceQueryClassSchema,
  mapAttendanceDalError,
} from "@/lib/firebase-attendance-schemas";

const rosterQuerySchema = z.object({
  className: attendanceQueryClassSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  cursor: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9:_-]+$/, "Invalid cursor format")
    .optional(),
});

/**
 * GET /api/firebase-auth/students/roster
 * - Approved, active ADMIN or class-authorized FACULTY only.
 * - Returns strictly minimal fields: `studentUid`, `studentName`, `className`, `rollNumber`.
 * - Bounded pagination: default 30, min 1, max 50.
 */
export async function GET(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { searchParams } = new URL(req.url);
    const parsedQuery = rosterQuerySchema.safeParse({
      className: searchParams.get("className") ?? undefined,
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

    const result = await listStudentRosterForCaller({
      callerRole: authResult.session.role,
      callerUid: authResult.session.uid,
      className: parsedQuery.data.className,
      limit: parsedQuery.data.limit,
      cursorUid: parsedQuery.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.students,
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
      { success: false, error: "Failed to load student roster" },
      { status: 500 }
    );
  }
}
