import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  createNoticeByStaff,
  listNoticesForCaller,
  normalizeNoticeCategory,
  normalizeNoticeStatus,
  NoticeDalError,
} from "@/lib/firestore-dal";
import {
  mapNoticeDalError,
  noticeCategorySchema,
  noticePdfUrlSchema,
  noticeStatusSchema,
  resolveOptionalNoticeDate,
} from "@/lib/firebase-notice-schemas";

const listNoticesQuerySchema = z.object({
  category: z.string().trim().min(1).max(40).optional(),
  status: noticeStatusSchema.optional(),
  pinned: z.enum(["true", "false"]).optional(),
  mine: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().trim().min(1).max(128).optional(),
});

const createNoticeSchema = z
  .object({
    title: z.string().trim().min(2, "Notice title must be at least 2 characters").max(200),
    category: noticeCategorySchema,
    content: z.string().trim().min(1, "Notice content is required").max(16_000),
    pdfUrl: noticePdfUrlSchema,
    pinned: z.boolean().default(false),
    status: noticeStatusSchema.optional(),
    date: z.string().trim().max(64).nullable().optional(),
    publishDate: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

/**
 * GET /api/firebase-auth/notices
 * - Public & STUDENT: only `PUBLISHED` notices (no private author metadata).
 * - FACULTY: `PUBLISHED` notices + caller's own `DRAFT` notices (or own `ARCHIVED` if explicitly requested).
 * - ADMIN: all notices across `PUBLISHED`, `DRAFT`, and `ARCHIVED`.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const parsedQuery = listNoticesQuerySchema.safeParse({
      category: searchParams.get("category") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      pinned: searchParams.get("pinned") ?? undefined,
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

    let categoryFilter;
    if (parsedQuery.data.category && parsedQuery.data.category.toUpperCase() !== "ALL") {
      const normalizedCat = normalizeNoticeCategory(parsedQuery.data.category);
      if (!normalizedCat) {
        return NextResponse.json(
          { success: false, error: "Invalid notice category filter" },
          { status: 400 }
        );
      }
      categoryFilter = normalizedCat;
    }

    const statusFilter = parsedQuery.data.status
      ? normalizeNoticeStatus(parsedQuery.data.status) ?? undefined
      : undefined;

    const pinnedFilter =
      parsedQuery.data.pinned === "true"
        ? true
        : parsedQuery.data.pinned === "false"
          ? false
          : undefined;

    const session = await getApprovedFirebaseSession(req);
    const result = await listNoticesForCaller({
      callerRole: session?.role ?? null,
      callerUid: session?.uid ?? null,
      category: categoryFilter,
      status: statusFilter,
      pinned: pinnedFilter,
      mine: parsedQuery.data.mine === "true",
      limit: parsedQuery.data.limit,
      cursorId: parsedQuery.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.notices,
      pagination: {
        limit: parsedQuery.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof NoticeDalError) {
      return mapNoticeDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load notices" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/firebase-auth/notices
 * - Approved, active ADMIN or FACULTY only.
 * - Defaults `status` to `DRAFT` unless explicitly specified.
 * - Sets `authorUid` and `authorName` strictly from verified session.
 */
export async function POST(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN", "FACULTY"] });
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const rawBody = await parseJsonBodyWithLimit(req, 32_768);
    const parsedBody = createNoticeSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid notice payload",
        },
        { status: 400 }
      );
    }

    const canonicalCategory = normalizeNoticeCategory(parsedBody.data.category);
    if (!canonicalCategory) {
      return NextResponse.json(
        { success: false, error: "Invalid notice category" },
        { status: 400 }
      );
    }

    const canonicalStatus = parsedBody.data.status
      ? normalizeNoticeStatus(parsedBody.data.status)
      : "DRAFT";
    if (!canonicalStatus) {
      return NextResponse.json(
        { success: false, error: "Invalid notice status" },
        { status: 400 }
      );
    }

    const resolvedDate = resolveOptionalNoticeDate(
      parsedBody.data.date,
      parsedBody.data.publishDate,
      true
    );
    if (resolvedDate.error || !resolvedDate.date) {
      return NextResponse.json(
        { success: false, error: resolvedDate.error || "Invalid notice date" },
        { status: 400 }
      );
    }

    const created = await createNoticeByStaff({
      title: parsedBody.data.title,
      category: canonicalCategory,
      content: parsedBody.data.content,
      pdfUrl: parsedBody.data.pdfUrl ?? null,
      pinned: parsedBody.data.pinned,
      status: canonicalStatus,
      date: resolvedDate.date,
      authorUid: authResult.session.uid,
      authorName: authResult.session.name,
    });

    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (err) {
    if (err instanceof NoticeDalError) {
      return mapNoticeDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to create notice" },
      { status: 500 }
    );
  }
}
