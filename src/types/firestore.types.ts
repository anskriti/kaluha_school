import type { Timestamp } from "firebase-admin/firestore";

export const COLLECTIONS = {
  USERS: "users",
  USERNAMES: "usernames",
  OTP_VERIFICATIONS: "otp_verifications",
  TEACHER_DIRECTORY: "teacher_directory",
  FACULTY_DIRECTORY_LINKS: "faculty_directory_links",
  SMC_MEMBERS: "smc_members",
  MANAGING_COMMITTEE_MEMBERS: "managing_committee_members",
  WEB_SETTINGS: "web_settings",
  NOTICES: "notices",
  EVENTS: "events",
  HOMEWORKS: "homeworks",
  ASSIGNMENTS: "assignments",
  STUDY_MATERIALS: "study_materials",
  VIDEOS: "videos",
  ROUTINES: "routines",
  RESULTS: "results",
  ATTENDANCE: "attendance",
  APPLICATIONS: "applications",
  COMPLAINTS: "complaints",
  CONTACT_REQUESTS: "contact_requests",
  ALUMNI_PROFILES: "alumni_profiles",
  FEEDBACKS: "feedbacks",
  NEWSLETTER_SUBSCRIBERS: "newsletter_subscribers",
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];

export type UserRole = "ADMIN" | "FACULTY" | "STUDENT";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";
export type AccountStatus = "ACTIVE" | "DISABLED";
export type OtpChannel = "EMAIL" | "MOBILE";
export type NoticeCategory =
  | "GENERAL"
  | "EXAMINATION"
  | "CLASS_ROUTINE"
  | "HOLIDAY"
  | "ADMISSION"
  | "RESULT"
  | "CIRCULAR"
  | "ACADEMICS";
export type NoticeStatus = "PUBLISHED" | "DRAFT" | "ARCHIVED";
export type NoticeDisplayStatus = "Published" | "Draft" | "Archived";
export type EventCategory = "EXAM" | "HOLIDAY" | "SPORTS" | "EVENT";
export type EventStatus = "PUBLISHED" | "DRAFT";
export type TaskStatus = "PUBLISHED" | "DRAFT";
export type RoutineType = "CLASS" | "EXAM";
export type RoutineStatus = "PUBLISHED" | "DRAFT" | "ARCHIVED";
export type PublicationStatus = "PUBLISHED" | "DRAFT" | "ARCHIVED";
export type ResultStatus = "PASS" | "FAIL";
export type AttendanceStatus = "PRESENT" | "ABSENT" | "LATE" | "LEAVE";
export type ApplicationType = "ADMISSION" | "LIBRARY_CARD" | "LEAVE" | "TC" | "NOC";
export type ApplicationStatus = "PENDING" | "APPROVED" | "REJECTED";
export type ComplaintStatus = "PENDING" | "RESOLVED";
export type ContactStatus = "NEW" | "RESOLVED";
export type AlumniStatus = "PENDING" | "APPROVED" | "REJECTED";
export type FeedbackRole = "PARENT" | "STUDENT" | "VISITOR" | "ALUMNI";

export interface FirebaseCustomClaims {
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  username: string;
  directoryId?: string;
  className?: string;
}

export interface TimestampedDoc {
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserDoc extends TimestampedDoc {
  uid: string;
  username: string;
  authEmail: string;
  email: string;
  name: string;
  mobile: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  verified: boolean;
  otpChannel?: OtpChannel | null;
  otpResendCount?: number;
  lastOtpSentAt?: Timestamp | null;
  remarks: string | null;
  reviewedByUid?: string | null;
  reviewedAt?: Timestamp | null;
  className: string | null;
  fatherName: string | null;
  rollNumber: string | null;
  dob: string | null;
  directoryId: string | null;
  employeeId: string | null;
  assignedClasses?: string[] | null;
  updatedByUid?: string | null;
  photoUrl: string | null;
  photoStoragePath: string | null;
  legacySource: string | null;
  legacyId: string | null;
}

export interface UsernameMappingDoc {
  username: string;
  uid: string;
  authEmail: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  createdAt: Timestamp;
}

/**
 * Private Admin-SDK-only 1:1 lock tying one active teacher_directory employeeId to at most one UID.
 */
export interface FacultyDirectoryLinkDoc extends TimestampedDoc {
  employeeId: string;
  uid: string;
  approvalStatus: Exclude<ApprovalStatus, "REJECTED">;
}

export interface OtpVerificationDoc {
  username: string;
  channel?: OtpChannel;
  destination?: string;
  mobile: string;
  otpHash: string;
  expiresAt: Timestamp;
  attempts: number;
  createdAt: Timestamp;
}

// Restricted to public, non-sensitive directory fields only (never store email, phone, or linkedUid).
export interface TeacherDirectoryDoc extends TimestampedDoc {
  employeeId: string;
  name: string;
  designation: string;
  qualification: string;
  subjects: string;
  imageUrl?: string | null;
  imageStoragePath?: string | null;
  isActive: boolean;
  displayOrder: number;
  joinDate?: string | null;
}

export interface GovernanceMemberDoc extends TimestampedDoc {
  name: string;
  designation: string;
  photoUrl: string | null;
  photoStoragePath: string | null;
  displayOrder: number;
}

export interface WebSettingDoc extends TimestampedDoc {
  key: string;
  value: string;
  updatedByUid: string | null;
}

export interface NoticeDoc extends TimestampedDoc {
  title: string;
  category: NoticeCategory;
  content: string;
  pdfUrl: string | null;
  pdfStoragePath: string | null;
  pinned: boolean;
  status: NoticeStatus;
  date: Timestamp;
  authorUid: string | null;
  authorName: string | null;
}

export interface EventDoc extends TimestampedDoc {
  title: string;
  description: string;
  date: Timestamp;
  category: EventCategory;
  status: EventStatus;
  authorUid: string | null;
  authorName: string | null;
}

export interface FacultyTaskDoc extends TimestampedDoc {
  className: string;
  subject: string;
  title: string;
  instruction: string;
  fileUrl: string | null;
  fileStoragePath: string | null;
  status: TaskStatus;
  facultyUid: string;
  facultyName: string;
  deadline: Timestamp;
}

export interface StudyMaterialDoc extends TimestampedDoc {
  className: string;
  subject: string;
  title: string;
  description: string | null;
  fileUrl: string;
  fileStoragePath: string | null;
  fileName: string | null;
  status: PublicationStatus;
  facultyUid: string;
  facultyName: string;
}

export interface VideoDoc extends TimestampedDoc {
  className: string;
  subject: string;
  title: string;
  description: string | null;
  videoUrl: string;
  videoId: string;
  pdfUrl: string | null;
  pdfStoragePath: string | null;
  status: PublicationStatus;
  facultyUid: string;
  facultyName: string;
}

export interface RoutineDoc extends TimestampedDoc {
  className: string | null;
  type: RoutineType;
  title: string;
  schedule: string | null;
  pdfUrl: string | null;
  pdfStoragePath: string | null;
  status: RoutineStatus;
  facultyUid: string;
  facultyName: string;
}

export interface ResultDoc extends TimestampedDoc {
  studentUid: string;
  studentUsername: string;
  studentName: string;
  className: string;
  rollNumber: string | null;
  examType: string;
  academicSession: string;
  subjectMarks: Record<string, number>;
  subjectMaxMarks: Record<string, number>;
  totalMarks: number;
  maxMarks: number;
  percentage: number;
  grade: string | null;
  status: ResultStatus | null;
  remarks: string | null;
  enteredByUid: string;
  enteredByName: string;
}

export interface AttendanceDoc extends TimestampedDoc {
  studentUid: string | null;
  studentId: string;
  studentName: string;
  className: string;
  rollNumber: string | null;
  date: Timestamp;
  dateKey: string;
  status: AttendanceStatus;
  remarks: string | null;
  markedByUid: string;
  markedByName: string;
}

export interface ApplicationDoc extends TimestampedDoc {
  type: ApplicationType;
  status: ApplicationStatus;
  studentUid: string | null;
  studentId: string;
  studentName: string;
  data: Record<string, unknown>;
  reviewedByUid: string | null;
}

export interface ComplaintDoc extends TimestampedDoc {
  studentUid: string | null;
  studentId: string;
  studentName: string;
  title: string;
  description: string;
  response: string | null;
  status: ComplaintStatus;
  resolvedByUid: string | null;
}

export interface ContactRequestDoc extends TimestampedDoc {
  name: string;
  email: string;
  phone: string;
  message: string;
  status: ContactStatus;
}

export interface AlumniProfileDoc extends TimestampedDoc {
  name: string;
  batchYear: string;
  email: string;
  mobile: string;
  profession: string;
  achievements: string | null;
  status: AlumniStatus;
}

export interface FeedbackDoc extends TimestampedDoc {
  name: string;
  email: string;
  role: FeedbackRole;
  content: string;
  rating: number;
}

export interface NewsletterSubscriberDoc extends TimestampedDoc {
  email: string;
}

export type Serialized<T> = {
  [K in keyof T]: T[K] extends Timestamp
    ? string
    : T[K] extends Timestamp | null
      ? string | null
      : T[K];
};

export type WithId<T> = Serialized<T> & { id: string };
