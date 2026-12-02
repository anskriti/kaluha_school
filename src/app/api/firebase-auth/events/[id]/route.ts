import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  deleteEventByStaff,
  EventDalError,
  getEventByIdForCaller,
  parseStrictEventDate,
  updateEventByStaff,
} from "@/lib/firestore-dal";

const EVENT_CATEGORIES = ["EXAM", "HOLIDAY", "SPORTS", "EVENT"] as const;
const EVENT_STATUSES = ["PUBLISHED", "DRAFT"] as const;

const eventIdSchema = z
  .string()
  .trim()
  .min(1, "Event ID is required")
  .max(128, "Invalid event ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid event ID"
  );

const patchEventSchema = z
  .object({
    title: z.string().trim().min(2, "Event title must be at least 2 characters").max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    date: z
      .string()
      .trim()
      .min(1, "Event date cannot be empty")
      .max(64)
      .refine((val) => parseStrictEventDate(val) !== null, {
        message: "Event date must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)",
      })
      .optional(),
    category: z.enum(EVENT_CATEGORIES).optional(),
    status: z.enum(EVENT_STATUSES).optional(),
  })
  .strict();

function mapEventDalError(err: EventDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}

/**
 * GET /api/firebase-auth/events/[id]
 * - ADMIN: any event.
 * - FACULTY: published events or own drafts (`404` for another user's draft).
 * - Public / STUDENT: published events only (`404` for drafts).
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: rawId } = await context.params;
    const parsedId = eventIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid event ID" }, { status: 400 });
    }

    const session = await getApprovedFirebaseSession(req);
    const event = await getEventByIdForCaller({
      eventId: parsedId.data,
      callerRole: session?.role ?? null,
      callerUid: session?.uid ?? null,
    });

    return NextResponse.json({ success: true, data: event });
  } catch (err) {
    if (err instanceof EventDalError) {
      return mapEventDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load event" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/firebase-auth/events/[id]
 * - ADMIN: may update any event.
 * - FACULTY: may update only events where `authorUid === session.uid`.
 * - Immutable ownership and timestamp fields are rejected via `.strict()`.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const { id: rawId } = await context.params;
    const parsedId = eventIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid event ID" }, { status: 400 });
    }

    const rawBody = await parseJsonBodyWithLimit(req, 16_384);
    const parsedBody = patchEventSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid event update fields",
        },
        { status: 400 }
      );
    }

    if (Object.keys(parsedBody.data).length === 0) {
      return NextResponse.json(
        { success: false, error: "At least one updatable field must be provided" },
        { status: 400 }
      );
    }

    let parsedDate: Date | undefined;
    if (parsedBody.data.date !== undefined) {
      const resolved = parseStrictEventDate(parsedBody.data.date);
      if (!resolved) {
        return NextResponse.json(
          { success: false, error: "Invalid event date" },
          { status: 400 }
        );
      }
      parsedDate = resolved;
    }

    const updated = await updateEventByStaff({
      eventId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
      patch: {
        title: parsedBody.data.title,
        description: parsedBody.data.description,
        date: parsedDate,
        category: parsedBody.data.category,
        status: parsedBody.data.status,
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof EventDalError) {
      return mapEventDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to update event" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/firebase-auth/events/[id]
 * - ADMIN: may delete any event.
 * - FACULTY: may delete only events where `authorUid === session.uid`.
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
    const parsedId = eventIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid event ID" }, { status: 400 });
    }

    await deleteEventByStaff({
      eventId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
    });

    return NextResponse.json({
      success: true,
      message: "Event deleted successfully",
    });
  } catch (err) {
    if (err instanceof EventDalError) {
      return mapEventDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to delete event" },
      { status: 500 }
    );
  }
}
