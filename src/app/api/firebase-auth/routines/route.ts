import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  ALLOWED_CLASS_NAMES,
  createRoutineByStaff,
  listRoutinesForCaller,
  normalizeClassName,
  normalizeRoutineStatus,
  RoutineDalError,
} from "@/lib/firestore-dal";
import {
  mapRoutineDalError,
  normalizeRoutineScheduleInput,
  ROUTINE_TYPES,
  routineOptionalClassSchema,
  routinePdfUrlSchema,
  routineScheduleSchema,
  routineStatusSchema,
} from "@/lib/firebase-routine-schemas";

const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);

const listRoutinesQuerySchema = z.object({
  className: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .refine((val) => {
      const normalized = normalizeClassName(val);
      return normalized === "ALL" || ALLOWED_CLASS_SET.has(normalized);
    }, "Class filter must be ALL or one of V, VI, VII, VIII, IX, or X")
    .optional(),
  type: z.enum(ROUTINE_TYPES).optional(),
  status: routineStatusSchema.optional(),
  mine: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().trim().min(1).max(128).optional(),
});

const createRoutineSchema = z
  .object({
    className: routineOptionalClassSchema,
    type: z.enum(ROUTINE_TYPES),
    title: z.string().trim().min(2, "Routine title must be at least 2 characters").max(200),
    schedule: routineScheduleSchema,
    pdfUrl: routinePdfUrlSchema,
    status: routineStatusSchema.optional(),
  })
  .strict();

/**
 * GET /api/firebase-auth/routines
 * - Public & STUDENT: only `PUBLISHED` routines (no `facultyUid` or `pdfStoragePath`).
 * - FACULTY: `PUBLISHED` routines + own `DRAFT` routines (or own `ARCHIVED` via `?status=ARCHIVED`).
 * - ADMIN: all routines across `PUBLISHED`, `DRAFT`, and `ARCHIVED`.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const parsedQuery = listRoutinesQuerySchema.safeParse({
      className: searchParams.get("className") ?? undefined,
      type: searchParams.get("type") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      mine: searchParams.get("mine") ?? undefined,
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

    const statusFilter = parsedQuery.data.status
      ? normalizeRoutineStatus(parsedQuery.data.status) ?? undefined
      : undefined;

    const session = await getApprovedFirebaseSession(req);
    const result = await listRoutinesForCaller({
      callerRole: session?.role ?? null,
      callerUid: session?.uid ?? null,
      className: parsedQuery.data.className,
      type: parsedQuery.data.type,
      status: statusFilter,
      mine: parsedQuery.data.mine === "true",
      limit: parsedQuery.data.limit,
      cursorId: parsedQuery.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.routines,
      pagination: {
        limit: parsedQuery.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof RoutineDalError) {
      return mapRoutineDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load routines" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/firebase-auth/routines
 * - Approved, active ADMIN or FACULTY only.
 * - Defaults `status` to `DRAFT` unless explicitly supplied.
 * - Sets `facultyUid` and `facultyName` strictly from verified session.
 */
export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const rawBody = await parseJsonBodyWithLimit(req, 32_768);
    const parsedBody = createRoutineSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid routine payload",
        },
        { status: 400 }
      );
    }

    const canonicalStatus = parsedBody.data.status
      ? normalizeRoutineStatus(parsedBody.data.status)
      : "DRAFT";
    if (!canonicalStatus) {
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

    const created = await createRoutineByStaff({
      className: parsedBody.data.className ?? null,
      type: parsedBody.data.type,
      title: parsedBody.data.title,
      schedule: normalizedSchedule.value ?? null,
      pdfUrl: parsedBody.data.pdfUrl ?? null,
      status: canonicalStatus,
      facultyUid: authResult.session.uid,
      facultyName: authResult.session.name,
    });

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (err) {
    if (err instanceof RoutineDalError) {
      return mapRoutineDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to create routine" },
      { status: 500 }
    );
  }
}
