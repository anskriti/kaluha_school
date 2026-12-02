import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authorizeApiRequest,
  FirebaseAuthGuardError,
  parseJsonBodyWithLimit,
} from "@/lib/firebase-auth-server";
import {
  deactivateTeacherDirectoryEntry,
  FacultyDirectoryLinkError,
  isAllowedTeacherImageUrl,
  updateTeacherDirectoryEntry,
} from "@/lib/firestore-dal";

const employeeIdParamSchema = z
  .string()
  .trim()
  .min(2)
  .max(32)
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid employee ID format");

const patchTeacherSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    designation: z.string().trim().min(2).max(80).optional(),
    qualification: z.string().trim().max(120).optional(),
    subjects: z.string().trim().max(200).optional(),
    imageUrl: z
      .string()
      .trim()
      .max(2048, "Image URL is too long")
      .url("Invalid image URL")
      .refine(
        isAllowedTeacherImageUrl,
        "Image URL must be an HTTPS Firebase Storage URL for project kaluhahignschool"
      )
      .nullable()
      .optional(),
    isActive: z.boolean().optional(),
    displayOrder: z.number().int().min(1).max(9999).optional(),
    joinDate: z.string().trim().max(32).nullable().optional(),
  })
  .strict();

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ employeeId: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { employeeId: rawEmployeeId } = await context.params;
    const parsedId = employeeIdParamSchema.safeParse(rawEmployeeId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid employee ID" },
        { status: 400 }
      );
    }

    const rawBody = await parseJsonBodyWithLimit(req, 8192);
    const parsedBody = patchTeacherSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.error.issues[0]?.message || "Invalid teacher update fields",
        },
        { status: 400 }
      );
    }

    if (Object.keys(parsedBody.data).length === 0) {
      return NextResponse.json(
        { success: false, error: "At least one public teacher field must be provided" },
        { status: 400 }
      );
    }

    const updated = await updateTeacherDirectoryEntry(parsedId.data, parsedBody.data);
    return NextResponse.json({
      success: true,
      data: updated,
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    if (err instanceof FacultyDirectoryLinkError) {
      const status =
        err.code === "LINK_NOT_FOUND"
          ? 404
          : err.code === "INVALID_INPUT"
            ? 400
            : 409;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to update teacher directory entry" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ employeeId: string }> }
) {
  try {
    const authResult = await authorizeApiRequest(req, { allowedRoles: ["ADMIN"] });
    if (authResult.errorResponse) return authResult.errorResponse;

    const { employeeId: rawEmployeeId } = await context.params;
    const parsedId = employeeIdParamSchema.safeParse(rawEmployeeId);
    if (!parsedId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid employee ID" },
        { status: 400 }
      );
    }

    const offboard = req.nextUrl.searchParams.get("offboard") === "true";
    const result = await deactivateTeacherDirectoryEntry(parsedId.data, { offboard });

    return NextResponse.json({
      success: true,
      message: result.releasedLink
        ? "Teacher directory record deactivated and offboarded"
        : "Teacher directory record deactivated",
      data: result,
    });
  } catch (err) {
    if (err instanceof FirebaseAuthGuardError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    if (err instanceof FacultyDirectoryLinkError) {
      const status =
        err.code === "LINK_NOT_FOUND"
          ? 404
          : err.code === "INVALID_INPUT"
            ? 400
            : 409;
      return NextResponse.json({ success: false, error: err.message }, { status });
    }
    return NextResponse.json(
      { success: false, error: "Failed to deactivate teacher directory entry" },
      { status: 500 }
    );
  }
}
