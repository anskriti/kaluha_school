import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  createResultByStaff,
  listResultsForCaller,
  ResultDalError,
} from "@/lib/firestore-dal";
import {
  adminOverrideGradeSchema,
  adminOverrideStatusSchema,
  extractSubjectEntriesFromPayload,
  mapResultDalError,
  normalizeResultRemarks,
  resultAcademicSessionSchema,
  resultClassSchema,
  resultExamTypeSchema,
  resultIdSchema,
  resultQueryClassSchema,
  resultRemarksSchema,
  resultSubjectFilterSchema,
  subjectEntriesSchema,
  subjectMarksRecordSchema,
  subjectMaxMarksRecordSchema,
} from "@/lib/firebase-results-schemas";

const listResultsQuerySchema = z.object({
  className: resultQueryClassSchema.optional(),
  examType: resultExamTypeSchema.optional(),
  academicSession: resultAcademicSessionSchema.optional(),
  subject: resultSubjectFilterSchema.optional(),
  studentUid: z.string().trim().min(1).max(128).optional(),
  studentUsername: z.string().trim().min(1).max(64).optional(),
  enteredByUid: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  cursor: resultIdSchema.optional(),
});

const postResultSchema = z
  .object({
    studentUid: z.string().trim().min(1).max(128).optional(),
    studentUsername: z.string().trim().min(1).max(64).optional(),
    className: resultClassSchema,
    examType: resultExamTypeSchema,
    academicSession: resultAcademicSessionSchema,
    subjects: subjectEntriesSchema.optional(),
    subjectMarks: subjectMarksRecordSchema.optional(),
    subjectMaxMarks: subjectMaxMarksRecordSchema.optional(),
    remarks: resultRemarksSchema,
    status: adminOverrideStatusSchema,
    grade: adminOverrideGradeSchema,
  })
  .strict()
  .refine((body) => Boolean(body.studentUid || body.studentUsername), {
    message: "Either studentUid or studentUsername is required",
  });

/**
 * GET /api/firebase-auth/results
 * - Unauthenticated / PENDING / REJECTED / DISABLED / revoked: rejected (401/403).
 * - STUDENT: own results only (`studentUid === session.uid`); rejects queries for other students/classes.
 * - FACULTY: authorized classes (`users/{uid}.assignedClasses`) and own entered records (`enteredByUid === session.uid`).
 * - ADMIN: all classes, sessions, and filters.
 */
export async function GET(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, {
      allowedRoles: ["ADMIN", "FACULTY", "STUDENT"],
    });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { searchParams } = new URL(req.url);
    const parsedQuery = listResultsQuerySchema.safeParse({
      className: searchParams.get("className") ?? undefined,
      examType: searchParams.get("examType") ?? undefined,
      academicSession: searchParams.get("academicSession") ?? undefined,
      subject: searchParams.get("subject") ?? undefined,
      studentUid: searchParams.get("studentUid") ?? undefined,
      studentUsername: searchParams.get("studentUsername") ?? undefined,
      enteredByUid: searchParams.get("enteredByUid") ?? undefined,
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

    const result = await listResultsForCaller({
      callerRole: authResult.session.role,
      callerUid: authResult.session.uid,
      callerUsername: authResult.session.username,
      callerClassName: authResult.session.className,
      className: parsedQuery.data.className,
      examType: parsedQuery.data.examType,
      academicSession: parsedQuery.data.academicSession,
      subject: parsedQuery.data.subject,
      studentUid: parsedQuery.data.studentUid,
      studentUsername: parsedQuery.data.studentUsername,
      enteredByUid: parsedQuery.data.enteredByUid,
      limit: parsedQuery.data.limit,
      cursorId: parsedQuery.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.results,
      pagination: {
        limit: parsedQuery.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof ResultDalError) return mapResultDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load examination results" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/firebase-auth/results
 * - Approved, active ADMIN or FACULTY (within authorized classes) only.
 * - Resolves student identity and class membership strictly from Firestore `users`.
 * - Prevents duplicate results per student, class, examType, and academicSession.
 * - Validates subject marks against class curriculum and computes totalMarks/maxMarks/percentage server-side.
 * - Leaves `grade` and `status` null unless explicitly overridden by ADMIN.
 */
export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const rawBody = await parseJsonBodyWithLimit(req, 32_768);
    const parsedBody = postResultSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid examination result payload",
        },
        { status: 400 }
      );
    }

    const callerRole = authResult.session.role as "ADMIN" | "FACULTY";
    if (
      callerRole !== "ADMIN" &&
      (parsedBody.data.status !== undefined || parsedBody.data.grade !== undefined)
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Only Admin can set or override grade or pass/fail status.",
        },
        { status: 403 }
      );
    }

    const extracted = extractSubjectEntriesFromPayload(parsedBody.data);
    if ("error" in extracted) {
      return NextResponse.json({ success: false, error: extracted.error }, { status: 400 });
    }

    const created = await createResultByStaff({
      callerRole,
      callerUid: authResult.session.uid,
      callerName: authResult.session.name,
      studentUid: parsedBody.data.studentUid,
      studentUsername: parsedBody.data.studentUsername,
      className: parsedBody.data.className,
      examType: parsedBody.data.examType,
      academicSession: parsedBody.data.academicSession,
      subjectEntries: extracted.entries,
      remarks: normalizeResultRemarks(parsedBody.data.remarks) ?? null,
      adminOverrideStatus: callerRole === "ADMIN" ? parsedBody.data.status : undefined,
      adminOverrideGrade: callerRole === "ADMIN" ? parsedBody.data.grade : undefined,
    });

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (err) {
    if (err instanceof ResultDalError) return mapResultDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to create examination result" },
      { status: 500 }
    );
  }
}
