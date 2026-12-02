import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALLOWED_CLASS_NAMES,
  AttendanceDalError,
  normalizeClassName,
  parseAttendanceDateKey,
} from "@/lib/firestore-dal";

export const ATTENDANCE_STATUSES = ["PRESENT", "ABSENT", "LATE", "LEAVE"] as const;
const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);

export const attendanceIdSchema = z
  .string()
  .trim()
  .min(1, "Attendance ID is required")
  .max(160, "Invalid attendance ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid attendance ID"
  );

export const attendanceClassSchema = z
  .string()
  .trim()
  .min(1, "Class name is required")
  .max(20, "Class name is too long")
  .refine((val) => ALLOWED_CLASS_SET.has(normalizeClassName(val)), {
    message: "Class must be one of V, VI, VII, VIII, IX, or X",
  });

export const attendanceQueryClassSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .refine((val) => {
    const normalized = normalizeClassName(val);
    return normalized === "ALL" || ALLOWED_CLASS_SET.has(normalized);
  }, "Class filter must be ALL or one of V, VI, VII, VIII, IX, or X");

export const attendanceDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format")
  .refine((val) => parseAttendanceDateKey(val) !== null, "Invalid calendar date");

export const attendanceRemarksSchema = z
  .string()
  .trim()
  .max(300, "Remarks must not exceed 300 characters")
  .refine((val) => !/[\u0000-\u001f\u007f]/.test(val), "Remarks contain invalid characters")
  .nullable()
  .optional();

export function normalizeAttendanceRemarks(
  value: string | null | undefined
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function mapAttendanceDalError(err: AttendanceDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}
