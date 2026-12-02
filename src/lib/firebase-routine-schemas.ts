import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ALLOWED_CLASS_NAMES,
  isAllowedProjectStorageUrl,
  normalizeClassName,
  normalizeRoutineStatus,
  RoutineDalError,
} from "@/lib/firestore-dal";

export const ROUTINE_TYPES = ["CLASS", "EXAM"] as const;
const ALLOWED_CLASS_SET: ReadonlySet<string> = new Set(ALLOWED_CLASS_NAMES);

export const routineIdSchema = z
  .string()
  .trim()
  .min(1, "Routine ID is required")
  .max(128, "Invalid routine ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid routine ID"
  );

export const routineOptionalClassSchema = z
  .string()
  .trim()
  .max(20, "Class name is too long")
  .refine((val) => val === "" || ALLOWED_CLASS_SET.has(normalizeClassName(val)), {
    message: "Class must be empty or one of V, VI, VII, VIII, IX, or X",
  })
  .nullable()
  .optional();

export const routineStatusSchema = z
  .string()
  .trim()
  .min(1, "Routine status is required")
  .max(20, "Routine status is too long")
  .refine((val) => normalizeRoutineStatus(val) !== null, {
    message: "Invalid routine status. Must be PUBLISHED, DRAFT, or ARCHIVED",
  });

export const routineScheduleSchema = z
  .union([z.string().trim().max(16_000), z.record(z.string(), z.unknown())])
  .nullable()
  .optional();

export const routinePdfUrlSchema = z
  .string()
  .trim()
  .max(2048, "PDF URL is too long")
  .url("Invalid PDF URL")
  .refine(
    isAllowedProjectStorageUrl,
    "PDF URL must be an HTTPS Firebase Storage URL for project kaluhahignschool"
  )
  .nullable()
  .optional();

export function normalizeRoutineScheduleInput(
  rawSchedule: z.infer<typeof routineScheduleSchema>
): { value: string | null | undefined; error?: string } {
  if (rawSchedule === undefined) {
    return { value: undefined };
  }
  if (rawSchedule === null) {
    return { value: null };
  }
  const str = typeof rawSchedule === "string" ? rawSchedule : JSON.stringify(rawSchedule);
  if (str.includes("\u0000")) {
    return { value: undefined, error: "Schedule contains invalid control characters" };
  }
  if (str.length > 16_000) {
    return { value: undefined, error: "Schedule exceeds maximum allowed length (16000)" };
  }
  return { value: str.trim() === "" ? null : str };
}

export function mapRoutineDalError(err: RoutineDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}
