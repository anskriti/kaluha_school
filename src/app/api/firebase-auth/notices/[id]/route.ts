import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  getApprovedFirebaseSession,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  deleteNoticeByStaff,
  getNoticeByIdForCaller,
  normalizeNoticeCategory,
  normalizeNoticeStatus,
  NoticeDalError,
  updateNoticeByStaff,
} from "@/lib/firestore-dal";
import {
  mapNoticeDalError,
  noticeCategorySchema,
  noticeIdSchema,
  noticePdfUrlSchema,
  noticeStatusSchema,
  resolveOptionalNoticeDate,
} from "@/lib/firebase-notice-schemas";

const putNoticeSchema = z
  .object({
    title: z.string().trim().min(2, "Notice title must be at least 2 characters").max(200),
    category: noticeCategorySchema,
    content: z.string().trim().min(1, "Notice content is required").max(16_000),
    pdfUrl: noticePdfUrlSchema,
    pinned: z.boolean().optional(),
    status: noticeStatusSchema.optional(),
    date: z.string().trim().max(64).nullable().optional(),
    publishDate: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

const patchNoticeSchema = z
  .object({
    title: z.string().trim().min(2, "Notice title must be at least 2 characters").max(200).optional(),
    category: noticeCategorySchema.optional(),
    content: z.string().trim().min(1, "Notice content cannot be empty").max(16_000).optional(),
    pdfUrl: noticePdfUrlSchema,
    pinned: z.boolean().optional(),
    status: noticeStatusSchema.optional(),
    date: z.string().trim().max(64).nullable().optional(),
    publishDate: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

/**
 * GET /api/firebase-auth/notices/[id]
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
    const parsedId = noticeIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid notice ID" }, { status: 400 });
    }

    const session = await getApprovedFirebaseSession(req);
    const notice = await getNoticeByIdForCaller({
      noticeId: parsedId.data,
      callerRole: session?.role ?? null,
      callerUid: session?.uid ?? null,
    });

    return NextResponse.json({ success: true, data: notice });
  } catch (err) {
    if (err instanceof NoticeDalError) {
      return mapNoticeDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load notice" },
      { status: 500 }
    );
  }
}

async function handleNoticeUpdate(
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
    const parsedId = noticeIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid notice ID" }, { status: 400 });
    }

    const rawBody = await parseJsonBodyWithLimit(req, 32_768);
    const parsedBody =
      mode === "PUT" ? putNoticeSchema.safeParse(rawBody) : patchNoticeSchema.safeParse(rawBody);

    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid notice update fields",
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

    const canonicalCategory = parsedBody.data.category
      ? normalizeNoticeCategory(parsedBody.data.category)
      : undefined;
    if (parsedBody.data.category !== undefined && !canonicalCategory) {
      return NextResponse.json(
        { success: false, error: "Invalid notice category" },
        { status: 400 }
      );
    }

    const canonicalStatus = parsedBody.data.status
      ? normalizeNoticeStatus(parsedBody.data.status)
      : undefined;
    if (parsedBody.data.status !== undefined && !canonicalStatus) {
      return NextResponse.json(
        { success: false, error: "Invalid notice status" },
        { status: 400 }
      );
    }

    const resolvedDate = resolveOptionalNoticeDate(
      parsedBody.data.date,
      parsedBody.data.publishDate,
      false
    );
    if (resolvedDate.error) {
      return NextResponse.json({ success: false, error: resolvedDate.error }, { status: 400 });
    }

    const updated = await updateNoticeByStaff({
      noticeId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
      patch: {
        title: parsedBody.data.title,
        category: canonicalCategory ?? undefined,
        content: parsedBody.data.content,
        pdfUrl: parsedBody.data.pdfUrl,
        pinned: parsedBody.data.pinned,
        status: canonicalStatus ?? undefined,
        date: resolvedDate.date,
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    if (err instanceof NoticeDalError) {
      return mapNoticeDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to update notice" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleNoticeUpdate(req, context, "PUT");
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return handleNoticeUpdate(req, context, "PATCH");
}

/**
 * DELETE /api/firebase-auth/notices/[id]
 * - ADMIN: delete any notice.
 * - FACULTY: delete only notices where `authorUid === session.uid`.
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
    const parsedId = noticeIdSchema.safeParse(rawId);
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: "Invalid notice ID" }, { status: 400 });
    }

    await deleteNoticeByStaff({
      noticeId: parsedId.data,
      callerRole: authResult.session.role as "ADMIN" | "FACULTY",
      callerUid: authResult.session.uid,
    });

    return NextResponse.json({
      success: true,
      message: "Notice deleted successfully",
    });
  } catch (err) {
    if (err instanceof NoticeDalError) {
      return mapNoticeDalError(err);
    }
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to delete notice" },
      { status: 500 }
    );
  }
}
