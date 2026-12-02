import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  AdminTransitionError,
  FacultyDirectoryLinkError,
  getUserForAdminByUid,
  transitionUserAccountStatusByAdmin,
} from "@/lib/firestore-dal";

const uidParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9:_-]+$/, "Invalid UID format");

const adminActionSchema = z
  .object({
    action: z.enum(["APPROVE", "REJECT", "DISABLE", "REACTIVATE"]),
    remarks: z.string().trim().max(500).nullable().optional(),
    releaseFacultyLinkOnOffboard: z.boolean().optional(),
  })
  .strict();

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ uid: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { uid: rawUid } = await context.params;
    const parsedUid = uidParamSchema.safeParse(rawUid);
    if (!parsedUid.success) {
      return NextResponse.json(
        { success: false, error: "Invalid user ID" },
        { status: 400 }
      );
    }

    const record = await getUserForAdminByUid(parsedUid.data);
    if (!record) {
      return NextResponse.json(
        { success: false, error: "User not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      data: record,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Failed to load user profile" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ uid: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;
    const { session } = authResult;

    const { uid: rawUid } = await context.params;
    const parsedUid = uidParamSchema.safeParse(rawUid);
    if (!parsedUid.success) {
      return NextResponse.json(
        { success: false, error: "Invalid user ID" },
        { status: 400 }
      );
    }
    const targetUid = parsedUid.data;

    if (targetUid === session.uid) {
      return NextResponse.json(
        {
          success: false,
          error: "Administrators cannot modify their own role, approval status, or account status",
        },
        { status: 403 }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 4096);
    const parsedBody = adminActionSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid account action payload",
        },
        { status: 400 }
      );
    }

    const existing = await getUserForAdminByUid(targetUid);
    if (!existing) {
      return NextResponse.json(
        { success: false, error: "User not found" },
        { status: 404 }
      );
    }
    const targetUser = existing.user;
    const { action, remarks, releaseFacultyLinkOnOffboard } = parsedBody.data;

    if (action === "APPROVE") {
      if (targetUser.role !== "STUDENT" && targetUser.role !== "FACULTY") {
        return NextResponse.json(
          { success: false, error: "Only STUDENT and FACULTY accounts can be approved via this workflow" },
          { status: 409 }
        );
      }
      if (!targetUser.verified) {
        return NextResponse.json(
          { success: false, error: "User must complete OTP verification before approval" },
          { status: 409 }
        );
      }
      if (targetUser.accountStatus !== "ACTIVE") {
        return NextResponse.json(
          { success: false, error: "Disabled accounts cannot be approved without reactivation" },
          { status: 409 }
        );
      }
      if (targetUser.role === "FACULTY" && !targetUser.employeeId) {
        return NextResponse.json(
          { success: false, error: "Faculty account is missing an official employee ID" },
          { status: 409 }
        );
      }

      const result = await transitionUserAccountStatusByAdmin({
        adminUid: session.uid,
        targetUid,
        approvalStatus: "APPROVED",
        accountStatus: "ACTIVE",
        remarks,
      });
      return NextResponse.json({ success: true, data: result });
    }

    if (action === "REJECT") {
      const result = await transitionUserAccountStatusByAdmin({
        adminUid: session.uid,
        targetUid,
        approvalStatus: "REJECTED",
        remarks,
        releaseFacultyLinkOnOffboard: Boolean(releaseFacultyLinkOnOffboard),
      });
      return NextResponse.json({ success: true, data: result });
    }

    if (action === "DISABLE") {
      const result = await transitionUserAccountStatusByAdmin({
        adminUid: session.uid,
        targetUid,
        accountStatus: "DISABLED",
        remarks,
        // DISABLE preserves existing approvalStatus and retains any faculty directory lock.
        releaseFacultyLinkOnOffboard: false,
      });
      return NextResponse.json({ success: true, data: result });
    }

    // action === "REACTIVATE"
    if (targetUser.approvalStatus === "REJECTED") {
      return NextResponse.json(
        {
          success: false,
          error: "Rejected accounts cannot be reactivated; explicit approval is required",
        },
        { status: 409 }
      );
    }

    const result = await transitionUserAccountStatusByAdmin({
      adminUid: session.uid,
      targetUid,
      accountStatus: "ACTIVE",
      remarks,
    });
    return NextResponse.json({ success: true, data: result });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    if (err instanceof FacultyDirectoryLinkError) {
      const status =
        err.code === "INVALID_INPUT"
          ? 400
          : err.code === "NOT_ACTIVE_TEACHER" ||
              err.code === "ALREADY_LINKED" ||
              err.code === "UID_MISMATCH" ||
              err.code === "INVALID_STATE" ||
              err.code === "LINK_NOT_FOUND"
            ? 409
            : 500;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    if (err instanceof AdminTransitionError) {
      const status =
        err.code === "FORBIDDEN"
          ? 403
          : err.code === "NOT_FOUND"
            ? 404
            : err.code === "INVALID_STATE"
              ? 409
              : 500;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    return NextResponse.json(
      { success: false, error: "Account management operation failed" },
      { status: 500 }
    );
  }
}
