import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import {
  isAllowedProjectStorageUrl,
  normalizeNoticeCategory,
  normalizeNoticeStatus,
  NoticeDalError,
  parseStrictEventDate,
} from "@/lib/firestore-dal";

export const noticeIdSchema = z
  .string()
  .trim()
  .min(1, "Notice ID is required")
  .max(128, "Invalid notice ID")
  .refine(
    (id) => id !== "." && id !== ".." && !id.includes("/") && !id.includes("\\"),
    "Invalid notice ID"
  );

export const noticeCategorySchema = z
  .string()
  .trim()
  .min(1, "Notice category is required")
  .max(40, "Notice category is too long")
  .refine((val) => normalizeNoticeCategory(val) !== null, {
    message:
      "Invalid notice category. Must be one of General Notice, Examination Notice, Class Routine, Holiday Notice, Admission Notice, Result Notice, Circular, or canonical category code",
  });

export const noticeStatusSchema = z
  .string()
  .trim()
  .min(1, "Notice status is required")
  .max(20, "Notice status is too long")
  .refine((val) => normalizeNoticeStatus(val) !== null, {
    message: "Invalid notice status. Must be PUBLISHED, DRAFT, or ARCHIVED",
  });

export const noticePdfUrlSchema = z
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

export function resolveOptionalNoticeDate(
  dateVal: string | null | undefined,
  publishDateVal: string | null | undefined,
  defaultToNow = false
): { date?: Date; error?: string } {
  const chosen =
    dateVal !== undefined && dateVal !== null && dateVal.trim() !== ""
      ? dateVal
      : publishDateVal !== undefined && publishDateVal !== null && publishDateVal.trim() !== ""
        ? publishDateVal
        : null;

  if (chosen === null) {
    return defaultToNow ? { date: new Date() } : {};
  }

  const parsed = parseStrictEventDate(chosen);
  if (!parsed) {
    return {
      error: "Notice date must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)",
    };
  }
  return { date: parsed };
}

export function mapNoticeDalError(err: NoticeDalError): NextResponse {
  const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 400;
  return NextResponse.json({ success: false, error: err.message }, { status });
}
