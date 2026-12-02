import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  deleteRoutineByStaff,
  getRoutineByIdForCaller,
  normalizeRoutineStatus,
  RoutineDalError,
  updateRoutineByStaff,
} from "@/lib/firestore-dal";
import {
  mapRoutineDalError,
  normalizeRoutineScheduleInput,
  ROUTINE_TYPES,
  routineIdSchema,
  routineOptionalClassSchema,
  routinePdfUrlSchema,
  routineScheduleSchema,
  routineStatusSchema,
} from "@/lib/firebase-routine-schemas";

const putRoutineSchema = z
  .object({
    className: routineOptionalClassSchema,
    type: z.enum(ROUTINE_TYPES),
    title: z.string().trim().min(2, "Routine title must be at least 2 characters").max(200),
    schedule: routineScheduleSchema,
    pdfUrl: routinePdfUrlSchema,
    status: routineStatusSchema,
  })
  .strict();

const patchRoutineSchema = z
  .object({
    className: routineOptionalClassSchema,
    type: z.enum(ROUTINE_TYPES).optional(),
    title: z.string().trim().min(2, "Routine title must be at least 2 characters").max(200).optional(),
    schedule: routineScheduleSchema,
    pdfUrl: routinePdfUrlSchema,
    status: routineStatusSchema.optional(),
  })
  .strict();

/**
 * GET /api/firebase-auth/routines/[id]
 * - Public & STUDENT: `PUBLISHED` only (`404` for drafts/archived).
 * - FACULTY: `PUBLISHED` or caller-owned `DRAFT`/`ARCHIVED` (`404` otherwise).
 * - ADMIN: all statuses.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: rawId } = await context.params;
    const parsedId = routineIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid routine ID" }, { status: 400 });
    }

    const session = await getApprovedFirebaseSession(req);
    const routine = await getRoutineByIdForCaller({
      routineId: parsedId.data,
      callerRole: session?.role ?? null,
      callerUid: session?.uid ?? null,
    });

    return NextResponse.json({ success: true, data: routine });
  } catch (err) {
    if (err instanceof RoutineDalError) {
      return mapRoutineDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load routine" },
      { status: 500 }
    );
  }
}

async function handleRoutineUpdate(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
  mode: "PUT" | "PATCH"
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const { id: rawId } = await context.params;
    const parsedId = routineIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid routine ID" }, { status: 400 });
    }

    const rawBody = await parseJsonBodyWithLimit(req, 32_768);
    const parsedBody =
      mode === "PUT" ? putRoutineSchema.safeParse(rawBody) : patchRoutineSchema.safeParse(rawBody);

    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid routine update fields",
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

    const canonicalStatus = parsedBody.data.status
      ? normalizeRoutineStatus(parsedBody.data.status)
      : undefined;
    if (parsedBody.data.status !== undefined && !canonicalStatus) {
      return NextResponse.json(
        { success: false, error: "Invalid routine status" },
        { status: 400 }
      );
    }

    const normalizedSchedule = normalizeRoutineScheduleInput(parsedBody.data.schedule);
    if (normalizedSchedule.error) {
      return NextResponse.json(
        { success: false, error: normalizedSchedule.error },
        { status: 400 }
      );
    }

    const updated = await updateRoutineByStaff({
      routineId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
      patch: {
        className: parsedBody.data.className,
        type: parsedBody.data.type,
        title: parsedBody.data.title,
        schedule: normalizedSchedule.value,
        pdfUrl: parsedBody.data.pdfUrl,
        status: canonicalStatus ?? undefined,
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof RoutineDalError) {
      return mapRoutineDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to update routine" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleRoutineUpdate(req, context, "PUT");
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleRoutineUpdate(req, context, "PATCH");
}

/**
 * DELETE /api/firebase-auth/routines/[id]
 * - ADMIN: delete any routine.
 * - FACULTY: delete only routines where `facultyUid === session.uid`.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const { id: rawId } = await context.params;
    const parsedId = routineIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid routine ID" }, { status: 400 });
    }

    await deleteRoutineByStaff({
      routineId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
    });

    return NextResponse.json({
      success: true,
      message: "Routine deleted successfully",
    });
  } catch (err) {
    if (err instanceof RoutineDalError) {
      return mapRoutineDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to delete routine" },
      { status: 500 }
    );
  }
}
