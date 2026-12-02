import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApiRequest } from "@/lib/firebase-auth-server";
import { AdminTransitionError, listUsersForAdmin } from "@/lib/firestore-dal";

const querySchema = z.object({
  approvalStatus: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
  accountStatus: z.enum(["ACTIVE", "DISABLED"]).optional(),
  role: z.enum(["STUDENT", "FACULTY", "ADMIN"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9:_-]+$/, "Invalid cursor format")
    .optional(),
});

export async function GET(req: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const sp = req.nextUrl.searchParams;
    const parsed = querySchema.safeParse({
      approvalStatus: sp.get("approvalStatus") || undefined,
      accountStatus: sp.get("accountStatus") || undefined,
      role: sp.get("role") || undefined,
      limit: sp.get("limit") || undefined,
      cursor: sp.get("cursor") || undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid query parameters",
        },
        { status: 400 }
      );
    }

    const result = await listUsersForAdmin({
      approvalStatus: parsed.data.approvalStatus,
      accountStatus: parsed.data.accountStatus,
      role: parsed.data.role,
      limit: parsed.data.limit,
      cursorUid: parsed.data.cursor,
    });

    return NextResponse.json({
      success: true,
      data: result.users,
      pagination: {
        limit: parsed.data.limit,
        nextCursor: result.nextCursor,
        hasMore: result.hasMore,
      },
    });
  } catch (err) {
    if (err instanceof AdminTransitionError) {
      const status =
        err.code === "FORBIDDEN"
          ? 403
          : err.code === "NOT_FOUND"
            ? 404
            : err.code === "INVALID_STATE"
              ? 400
              : 500;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to load users" },
      { status: 500 }
    );
  }
}
