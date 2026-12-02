import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  createEventByStaff,
  EventDalError,
  listEventsForCaller,
  parseStrictEventDate,
} from "@/lib/firestore-dal";

const EVENT_CATEGORIES = ["EXAM", "HOLIDAY", "SPORTS", "EVENT"] as const;
const EVENT_STATUSES = ["PUBLISHED", "DRAFT"] as const;

const getEventsQuerySchema = z.object({
  category: z.enum([...EVENT_CATEGORIES, "ALL"]).optional(),
  status: z.enum(EVENT_STATUSES).optional(),
  mine: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().trim().min(1).max(128).optional(),
});

const createEventSchema = z
  .object({
    title: z.string().trim().min(2, "Event title must be at least 2 characters").max(160),
    description: z.string().trim().max(2000).default(""),
    date: z
      .string()
      .trim()
      .min(1, "Event date is required")
      .max(64)
      .refine((val) => parseStrictEventDate(val) !== null, {
        message: "Event date must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)",
      }),
    category: z.enum(EVENT_CATEGORIES).default("EVENT"),
    status: z.enum(EVENT_STATUSES).default("DRAFT"),
  })
  .strict();

function mapEventDalError(err: EventDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}

/**
 * GET /api/firebase-auth/events
 * - Unauthenticated & STUDENT: only `PUBLISHED` events (no private author metadata).
 * - FACULTY: `PUBLISHED` events and caller's own `DRAFT` events.
 * - ADMIN: all events across all statuses.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const parsedQuery = getEventsQuerySchema.safeParse({
      category: searchParams.get("category") ?? undefined,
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

    const session = await getApprovedFirebaseSession(req);
    const category =
      parsedQuery.data.category && parsedQuery.data.category !== "ALL"
        ? parsedQuery.data.category
        : undefined;

    const result = await listEventsForCaller({
      callerRole: session?.role ?? null,
      callerUid: session?.uid ?? null,
      category,
      status: parsedQuery.data.status,
      mine: parsedQuery.data.mine === "true",
      limit: parsedQuery.data.limit,
      cursorId: parsedQuery.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.events,
      pagination: {
        limit: parsedQuery.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof EventDalError) {
      return mapEventDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load events" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/firebase-auth/events
 * - Approved, active ADMIN or FACULTY only.
 * - Derives `authorUid` and `authorName` strictly from verified Firebase session/profile.
 * - Defaults `status` to `DRAFT` unless explicitly specified.
 */
export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const rawBody = await parseJsonBodyWithLimit(req, 16_384);
    const parsedBody = createEventSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid event payload",
        },
        { status: 400 }
      );
    }

    const eventDate = parseStrictEventDate(parsedBody.data.date);
    if (!eventDate) {
      return NextResponse.json(
        { success: false, error: "Invalid event date" },
        { status: 400 }
      );
    }

    const created = await createEventByStaff({
      title: parsedBody.data.title,
      description: parsedBody.data.description,
      date: eventDate,
      category: parsedBody.data.category,
      status: parsedBody.data.status,
      authorUid: authResult.session.uid,
      authorName: authResult.session.name,
    });

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (err) {
    if (err instanceof EventDalError) {
      return mapEventDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to create event" },
      { status: 500 }
    );
  }
}
