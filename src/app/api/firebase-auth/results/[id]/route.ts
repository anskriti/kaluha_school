import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  deleteResultByAdmin,
  getResultByIdForCaller,
  ResultDalError,
  type SubjectMarkInputItem,
  updateResultByStaff,
} from "@/lib/firestore-dal";
import {
  adminOverrideGradeSchema,
  adminOverrideStatusSchema,
  extractSubjectEntriesFromPayload,
  mapResultDalError,
  normalizeResultRemarks,
  resultIdSchema,
  resultRemarksSchema,
  subjectEntriesSchema,
  subjectMarksRecordSchema,
  subjectMaxMarksRecordSchema,
} from "@/lib/firebase-results-schemas";

const putResultSchema = z
  .object({
    subjects: subjectEntriesSchema.optional(),
    subjectMarks: subjectMarksRecordSchema.optional(),
    subjectMaxMarks: subjectMaxMarksRecordSchema.optional(),
    remarks: resultRemarksSchema,
    status: adminOverrideStatusSchema,
    grade: adminOverrideGradeSchema,
  })
  .strict();

const patchResultSchema = z
  .object({
    subjects: subjectEntriesSchema.optional(),
    subjectMarks: subjectMarksRecordSchema.optional(),
    subjectMaxMarks: subjectMaxMarksRecordSchema.optional(),
    remarks: resultRemarksSchema,
    status: adminOverrideStatusSchema,
    grade: adminOverrideGradeSchema,
  })
  .strict();

/**
 * GET /api/firebase-auth/results/[id]
 * - Unauthenticated / PENDING / REJECTED / DISABLED / revoked: rejected (401/403).
 * - STUDENT: own result only (`404` otherwise).
 * - FACULTY: authorized classes and own entered records (`enteredByUid === session.uid`, `404` otherwise).
 * - ADMIN: any result record.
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
    const parsedId = resultIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid result ID" },
        { status: 400 }
      );
    }

    const record = await getResultByIdForCaller({
      resultId: parsedId.data,
      callerRole: authResult.session.role,
      callerUid: authResult.session.uid,
    });

    return NextResponse.json({ success: true, data: record });
  } catch (err) {
    if (err instanceof ResultDalError) return mapResultDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load examination result" },
      { status: 500 }
    );
  }
}

async function handleResultUpdate(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
  mode: "PUT" | "PATCH"
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { id: rawId } = await context.params;
    const parsedId = resultIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid result ID" },
        { status: 400 }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 32_768);
    const parsedBody =
      mode === "PUT"
        ? putResultSchema.safeParse(rawBody)
        : patchResultSchema.safeParse(rawBody);

    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid examination result update fields",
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

    const hasMarkFields =
      parsedBody.data.subjects !== undefined ||
      parsedBody.data.subjectMarks !== undefined ||
      parsedBody.data.subjectMaxMarks !== undefined;

    let subjectEntries: SubjectMarkInputItem[] | undefined;
    if (mode === "PUT" || hasMarkFields) {
      const extracted = extractSubjectEntriesFromPayload(parsedBody.data);
      if ("error" in extracted) {
        return NextResponse.json({ success: false, error: extracted.error }, { status: 400 });
      }
      subjectEntries = extracted.entries;
    }

    const updated = await updateResultByStaff({
      resultId: parsedId.data,
      callerRole,
      callerUid: authResult.session.uid,
      subjectEntries,
      remarks:
        mode === "PUT"
          ? (normalizeResultRemarks(parsedBody.data.remarks) ?? null)
          : normalizeResultRemarks(parsedBody.data.remarks),
      adminOverrideStatus: callerRole === "ADMIN" ? parsedBody.data.status : undefined,
      adminOverrideGrade: callerRole === "ADMIN" ? parsedBody.data.grade : undefined,
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof ResultDalError) return mapResultDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to update examination result" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleResultUpdate(req, context, "PUT");
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleResultUpdate(req, context, "PATCH");
}

/**
 * DELETE /api/firebase-auth/results/[id]
 * - Approved, active ADMIN only.
 * - FACULTY and STUDENT are rejected (403 Forbidden).
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { id: rawId } = await context.params;
    const parsedId = resultIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid result ID" },
        { status: 400 }
      );
    }

    await deleteResultByAdmin({
      resultId: parsedId.data,
      adminUid: authResult.session.uid,
    });

    return NextResponse.json({
      success: true,
      message: "Examination result deleted successfully",
    });
  } catch (err) {
    if (err instanceof ResultDalError) return mapResultDalError(err);
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to delete examination result" },
      { status: 500 }
    );
  }
}
