"use client";

import { useAuth, useSession, signOut } from "@/hooks/useAuth";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Settings, CheckCircle, XCircle, Users, Trash2, Download, RefreshCw,
  BarChart3, Database, Menu, Sun, Moon, LogOut, ChevronRight, Mail,
  Bell, X, Calendar, BookOpen, Award, AlertCircle, UserCheck, ShieldAlert, Edit3
} from "lucide-react";

const ALL_CLASSES = ["V", "VI", "VII", "VIII", "IX", "X"] as const;

export default function AdminDashboard() {
  const { data: session, status } = useSession();
  const { refreshSession } = useAuth();
  const router = useRouter();

  // Layout & Theme States
  const [darkMode, setDarkMode] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("cms");
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  // Firebase Datasets
  const [students, setStudents] = useState<any[]>([]);
  const [facultyUsers, setFacultyUsers] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [notices, setNotices] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [routines, setRoutines] = useState<any[]>([]);
  const [homeworks, setHomeworks] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [attendanceLogs, setAttendanceLogs] = useState<any[]>([]);
  const [resultsList, setResultsList] = useState<any[]>([]);

  // Hybrid PocketBase Datasets (retained on PocketBase until migrated)
  const [applications, setApplications] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [alumni, setAlumni] = useState<any[]>([]);
  const [legacyNotice, setLegacyNotice] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // User Approval & Search Filters
  const [searchName, setSearchName] = useState("");
  const [searchClass, setSearchClass] = useState("");
  const [searchRoll, setSearchRoll] = useState("");
  const [searchStatus, setSearchStatus] = useState("PENDING");
  const [facultySearch, setFacultySearch] = useState("");
  const [facultyApprovalFilter, setFacultyApprovalFilter] = useState("PENDING");
  const [userRemarksMap, setUserRemarksMap] = useState<Record<string, string>>({});
  const [facultyClassesMap, setFacultyClassesMap] = useState<Record<string, string[]>>({});

  // CMS state
  const [welcomeText, setWelcomeText] = useState("");
  const [hoiText, setHoiText] = useState("");

  // Notice & Event Form states
  const [editingNoticeId, setEditingNoticeId] = useState<string | null>(null);
  const [noticeTitle, setNoticeTitle] = useState("");
  const [noticeCat, setNoticeCat] = useState("General Notice");
  const [noticeContent, setNoticeContent] = useState("");
  const [noticeStatus, setNoticeStatus] = useState<"Published" | "Draft">("Published");
  const [noticePinned, setNoticePinned] = useState(false);

  const [eventTitle, setEventTitle] = useState("");
  const [eventDate, setEventDate] = useState(new Date().toISOString().split("T")[0]);
  const [eventCategory, setEventCategory] = useState<"EVENT" | "EXAM" | "HOLIDAY" | "SPORTS">("EVENT");
  const [eventStatus, setEventStatus] = useState<"PUBLISHED" | "DRAFT">("PUBLISHED");
  const [eventDesc, setEventDesc] = useState("");

  // Teacher Directory Form states
  const [tEmpId, setTEmpId] = useState("");
  const [tName, setTName] = useState("");
  const [tDesg, setTDesg] = useState("");
  const [tQual, setTQual] = useState("");
  const [tSubj, setTSubj] = useState("");

  // System status
  const [cacheStatus, setCacheStatus] = useState("READY");

  const showSuccess = (msg: string) => {
    setErrorMsg(null);
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 4000);
  };

  const showError = (msg: string) => {
    setSuccessMsg(null);
    setErrorMsg(msg);
  };

  // Redirect if not admin
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
    } else if (session && session.user.role !== "ADMIN") {
      router.push(`/dashboard/${session.user.role.toLowerCase()}`);
    }
  }, [session, status, router]);

  const fetchData = useCallback(async () => {
    if (!session || session.user.role !== "ADMIN") return;
    setLoading(true);
    try {
      const requests = await Promise.allSettled([
        fetch("/api/firebase-auth/settings", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/admin/users?role=STUDENT&limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/admin/users?role=FACULTY&limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/teachers?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/notices?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/events?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/routines?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/homework?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/assignments?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/attendance?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        fetch("/api/firebase-auth/results?limit=50", { credentials: "same-origin" }).then((r) => r.json()),
        // Hybrid PocketBase portal endpoints (until migrated to Firebase)
        fetch("/api/applications").then((r) => r.json()),
        fetch("/api/contact").then((r) => r.json()),
        fetch("/api/alumni").then((r) => r.json()),
      ]);

      const readJson = (idx: number) =>
        requests[idx].status === "fulfilled" ? requests[idx].value : null;

      const setPayload = readJson(0);
      if (setPayload?.success && setPayload.data) {
        setWelcomeText(setPayload.data.welcome_message || "");
        setHoiText(setPayload.data.hoi_message || "");
      }

      const stuPayload = readJson(1);
      const facPayload = readJson(2);
      const loadedStudents =
        stuPayload?.success && Array.isArray(stuPayload.data) ? stuPayload.data : [];
      const loadedFaculty =
        facPayload?.success && Array.isArray(facPayload.data) ? facPayload.data : [];

      if (stuPayload?.success) setStudents(loadedStudents);
      if (facPayload?.success) setFacultyUsers(loadedFaculty);

      const classInit: Record<string, string[]> = {};
      const remarksInit: Record<string, string> = {};
      for (const u of [...loadedStudents, ...loadedFaculty]) {
        remarksInit[u.uid] = u.remarks || "";
        if (u.role === "FACULTY") {
          classInit[u.uid] = Array.isArray(u.assignedClasses) ? u.assignedClasses : [];
        }
      }
      setFacultyClassesMap(classInit);
      setUserRemarksMap(remarksInit);

      const teaPayload = readJson(3);
      if (teaPayload?.success && Array.isArray(teaPayload.data)) setTeachers(teaPayload.data);

      const notPayload = readJson(4);
      if (notPayload?.success && Array.isArray(notPayload.data)) setNotices(notPayload.data);

      const evPayload = readJson(5);
      if (evPayload?.success && Array.isArray(evPayload.data)) setEvents(evPayload.data);

      const rtPayload = readJson(6);
      if (rtPayload?.success && Array.isArray(rtPayload.data)) setRoutines(rtPayload.data);

      const hwPayload = readJson(7);
      if (hwPayload?.success && Array.isArray(hwPayload.data)) setHomeworks(hwPayload.data);

      const asgPayload = readJson(8);
      if (asgPayload?.success && Array.isArray(asgPayload.data)) setAssignments(asgPayload.data);

      const attPayload = readJson(9);
      if (attPayload?.success && Array.isArray(attPayload.data)) setAttendanceLogs(attPayload.data);

      const resPayload = readJson(10);
      if (resPayload?.success && Array.isArray(resPayload.data)) setResultsList(resPayload.data);

      const appPayload = readJson(11);
      const conPayload = readJson(12);
      const alPayload = readJson(13);
      if (appPayload?.success) setApplications(appPayload.data || []);
      if (conPayload?.success) setContacts(conPayload.data || []);
      if (alPayload?.success) setAlumni(alPayload.data || []);

      if (!appPayload?.success || !conPayload?.success) {
        setLegacyNotice(
          "Hybrid mode active: PocketBase applications/mailbox require a legacy PocketBase admin session or pending Firebase API migration."
        );
      } else {
        setLegacyNotice(null);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load admin datasets.");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (session && session.user.role === "ADMIN") {
      void fetchData();
    }
  }, [session, fetchData]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const updates: Array<{ key: string; value: string }> = [];
    if (welcomeText.trim()) updates.push({ key: "welcome_message", value: welcomeText.trim() });
    if (hoiText.trim()) updates.push({ key: "hoi_message", value: hoiText.trim() });

    if (updates.length === 0) {
      showError("Please enter a Welcome Message or HOI Desk Message before saving.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const responses = await Promise.all(
        updates.map((payload) =>
          fetch("/api/firebase-auth/settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify(payload),
          }).then((r) => r.json())
        )
      );
      const failed = responses.find((r) => !r.success);
      if (failed) {
        showError(failed.error || "Failed to save homepage settings.");
      } else {
        showSuccess("CMS Homepage settings saved to Firestore!");
        void fetchData();
      }
    } catch {
      showError("Network error while saving settings.");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const targetUrl = editingNoticeId
        ? `/api/firebase-auth/notices/${encodeURIComponent(editingNoticeId)}`
        : "/api/firebase-auth/notices";
      const res = await fetch(targetUrl, {
        method: editingNoticeId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title: noticeTitle,
          category: noticeCat,
          content: noticeContent,
          pinned: noticePinned,
          status: noticeStatus,
        }),
      });
      const data = await res.json();
      if (data.success) {
        const wasEdit = Boolean(editingNoticeId);
        setEditingNoticeId(null);
        setNoticeTitle("");
        setNoticeContent("");
        setNoticePinned(false);
        setNoticeStatus("Published");
        showSuccess(wasEdit ? "Notice updated successfully!" : "Notice saved successfully!");
        void fetchData();
      } else {
        showError(data.error || "Failed to save notice.");
      }
    } catch {
      showError("Network error while saving notice.");
    } finally {
      setLoading(false);
    }
  };

  const handleStartEditNotice = (item: {
    id: string;
    title?: string;
    category?: string;
    content?: string;
    pinned?: boolean;
    status?: string;
    statusCode?: string;
  }) => {
    setEditingNoticeId(item.id);
    setNoticeTitle(item.title || "");
    setNoticeCat(item.category || "General Notice");
    setNoticeContent(item.content || "");
    setNoticePinned(Boolean(item.pinned));
    setNoticeStatus(
      item.status === "Draft" || item.statusCode === "DRAFT" ? "Draft" : "Published"
    );
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/firebase-auth/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title: eventTitle,
          description: eventDesc,
          date: eventDate,
          category: eventCategory,
          status: eventStatus,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setEventTitle("");
        setEventDesc("");
        showSuccess("School event created!");
        void fetchData();
      } else {
        showError(data.error || "Failed to create event.");
      }
    } catch {
      showError("Network error while creating event.");
    } finally {
      setLoading(false);
    }
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/firebase-auth/teachers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          employeeId: tEmpId.trim().toUpperCase(),
          name: tName,
          designation: tDesg,
          qualification: tQual,
          subjects: tSubj,
          displayOrder: teachers.length + 1,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setTEmpId("");
        setTName("");
        setTDesg("");
        setTQual("");
        setTSubj("");
        showSuccess("Teacher directory record created!");
        void fetchData();
      } else {
        showError(data.error || "Failed to add teacher.");
      }
    } catch {
      showError("Network error while adding teacher.");
    } finally {
      setLoading(false);
    }
  };

  const handleUserStatusAction = async (
    uid: string,
    action: "APPROVE" | "REJECT" | "DISABLE" | "REACTIVATE"
  ) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/firebase-auth/admin/users/${encodeURIComponent(uid)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          action,
          remarks: userRemarksMap[uid]?.trim() || null,
        }),
      });
      const data = await res.json();
      if (res.status === 401 || res.status === 403) {
        if (refreshSession) void refreshSession();
        showError(
          res.status === 403 && data?.error === "Insufficient permissions for this role"
            ? "Insufficient permissions for this role — your browser session changed (e.g. another tab logged in as Faculty or Student). Please sign in again as Admin."
            : data?.error || `Authorization failed (${res.status}).`
        );
        return;
      }
      if (data.success) {
        showSuccess(`Account ${action.toLowerCase()} completed successfully.`);
        void fetchData();
      } else {
        showError(data.error || `Failed to ${action.toLowerCase()} account.`);
      }
    } catch {
      showError("Network error while updating user account status.");
    } finally {
      setLoading(false);
    }
  };

  const handleSaveFacultyClasses = async (uid: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const assignedClasses = facultyClassesMap[uid] || [];
      const res = await fetch(`/api/firebase-auth/admin/users/${encodeURIComponent(uid)}/classes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ assignedClasses }),
      });
      const data = await res.json();
      if (res.status === 401 || res.status === 403) {
        if (refreshSession) void refreshSession();
        showError(
          res.status === 403 && data?.error === "Insufficient permissions for this role"
            ? "Insufficient permissions for this role — your active browser session is no longer Admin (another tab may have signed in as Faculty/Student). Please sign in as Admin again."
            : data?.error || `Authorization failed (${res.status}).`
        );
        return;
      }
      if (data.success) {
        const savedClasses = Array.isArray(data.data?.assignedClasses)
          ? data.data.assignedClasses
          : assignedClasses;
        setFacultyClassesMap((prev) => ({ ...prev, [uid]: savedClasses }));
        setFacultyUsers((prev) =>
          prev.map((u) => (u.uid === uid ? { ...u, assignedClasses: savedClasses } : u))
        );
        showSuccess(
          savedClasses.length > 0
            ? `Faculty class assignments saved (${savedClasses.map((c: string) => `Class ${c}`).join(", ")})!`
            : "Faculty class assignments cleared."
        );
        void fetchData();
      } else {
        showError(data.error || "Failed to assign classes.");
      }
    } catch {
      showError("Network error while assigning classes.");
    } finally {
      setLoading(false);
    }
  };

  const handleToggleAcademicStatus = async (
    module: "notices" | "events" | "routines" | "homework" | "assignments",
    id: string,
    nextStatus: string
  ) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/firebase-auth/${module}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (data.success) {
        showSuccess("Publication status updated.");
        void fetchData();
      } else {
        showError(data.error || "Failed to update status.");
      }
    } catch {
      showError("Network error updating item status.");
    } finally {
      setLoading(false);
    }
  };

  const handleFirebaseDelete = async (
    module: "notices" | "events" | "routines" | "homework" | "assignments" | "results" | "teachers",
    id: string
  ) => {
    if (!confirm(`Confirm deletion/deactivation of this ${module} record?`)) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/firebase-auth/${module}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = await res.json();
      if (data.success) {
        showSuccess(data.message || "Record deleted successfully.");
        void fetchData();
      } else {
        showError(data.error || "Deletion failed.");
      }
    } catch {
      showError("Network error while deleting record.");
    } finally {
      setLoading(false);
    }
  };

  const handleResultOverride = async (
    resultId: string,
    nextStatus: "PASS" | "FAIL" | null,
    nextGrade: string | null
  ) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/firebase-auth/results/${encodeURIComponent(resultId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ status: nextStatus, grade: nextGrade }),
      });
      const data = await res.json();
      if (data.success) {
        showSuccess("Result status/grade updated.");
        void fetchData();
      } else {
        showError(data.error || "Failed to update result.");
      }
    } catch {
      showError("Network error updating result.");
    } finally {
      setLoading(false);
    }
  };

  // Hybrid PocketBase Actions
  const handleAppStatus = async (id: string, nextStatus: string) => {
    try {
      const res = await fetch("/api/applications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const data = await res.json();
      if (data.success) {
        showSuccess("Application status updated!");
        void fetchData();
      } else {
        showError(data.error || "PocketBase admin session required for legacy applications.");
      }
    } catch {
      showError("Failed to update application.");
    }
  };

  const handleAlumniStatus = async (id: string, nextStatus: string) => {
    try {
      const res = await fetch("/api/alumni", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const data = await res.json();
      if (data.success) {
        showSuccess("Alumni profile updated!");
        void fetchData();
      } else {
        showError(data.error || "Failed to update alumni status.");
      }
    } catch {
      showError("Failed to update alumni.");
    }
  };

  const normalizedFilterClass = searchClass.replace(/^Class\s+/i, "").trim().toUpperCase();
  const filteredStudents = students.filter((stu) => {
    const matchesName = (stu.name || "").toLowerCase().includes(searchName.toLowerCase());
    const matchesClass = normalizedFilterClass
      ? (stu.className || "").toUpperCase() === normalizedFilterClass
      : true;
    const matchesRoll = searchRoll ? String(stu.rollNumber || "") === searchRoll.trim() : true;
    const matchesStatus = searchStatus ? stu.approvalStatus === searchStatus : true;
    return matchesName && matchesClass && matchesRoll && matchesStatus;
  });

  const teacherDirectoryByEmpId = new Map<string, { designation?: string; subjects?: string; isActive?: boolean }>();
  for (const t of teachers) {
    const key = String(t.employeeId || t.id || "").trim().toUpperCase();
    if (key) {
      teacherDirectoryByEmpId.set(key, t);
    }
  }

  const filteredFacultyApprovals = facultyUsers.filter((fac) => {
    const empKey = String(fac.employeeId || "").trim().toUpperCase();
    const dirInfo = empKey ? teacherDirectoryByEmpId.get(empKey) : undefined;
    const term = facultySearch.trim().toLowerCase();
    const matchesSearch =
      !term ||
      String(fac.name || "").toLowerCase().includes(term) ||
      String(fac.employeeId || "").toLowerCase().includes(term) ||
      String(fac.email || "").toLowerCase().includes(term) ||
      String(dirInfo?.designation || "").toLowerCase().includes(term) ||
      String(dirInfo?.subjects || "").toLowerCase().includes(term);
    const matchesStatus = facultyApprovalFilter
      ? fac.approvalStatus === facultyApprovalFilter
      : true;
    return matchesSearch && matchesStatus;
  });

  const handleExport = (dataset: any[], name: string) => {
    if (!dataset.length) return alert("No records available to export.");
    const headers = Object.keys(dataset[0]);
    const csv = dataset.map((row) =>
      headers.map((h) => JSON.stringify(row[h] === null || row[h] === undefined ? "" : row[h])).join(",")
    );
    csv.unshift(headers.join(","));
    const blob = new Blob([csv.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}_export.csv`;
    link.click();
  };

  const handleDBBackup = () => {
    const backupState = {
      backupDate: new Date().toISOString(),
      settings: { welcomeText, hoiText },
      teachersRoster: teachers,
      noticesCirculars: notices,
      events,
      studentsCount: students.length,
      facultyCount: facultyUsers.length,
    };
    const blob = new Blob([JSON.stringify(backupState, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `school_db_backup_${new Date().toISOString().substring(0, 10)}.json`;
    link.click();
    showSuccess("JSON snapshot downloaded!");
  };

  const handleRefreshAll = async () => {
    setCacheStatus("SYNCING...");
    await fetchData();
    setCacheStatus("SYNCHRONIZED");
    showSuccess("All datasets refreshed from Firebase!");
  };

  if (status === "loading" || !session) {
    return (
      <div className="text-center py-40 text-xs font-black text-slate-400">
        Loading admin operations panel...
      </div>
    );
  }

  const sidebarLinks = [
    { id: "cms", label: "CMS Settings", icon: <Settings size={16} /> },
    { id: "students", label: "Student Approval", icon: <Users size={16} /> },
    { id: "facultyApprovals", label: "Faculty Approval", icon: <ShieldAlert size={16} /> },
    { id: "faculty", label: "Faculty & Classes", icon: <UserCheck size={16} /> },
    { id: "staff", label: "Teacher Directory", icon: <Users size={16} /> },
    { id: "notices", label: "Notices & Events", icon: <Bell size={16} /> },
    { id: "academics", label: "Routines & Tasks", icon: <BookOpen size={16} /> },
    { id: "records", label: "Attendance & Results", icon: <Award size={16} /> },
    { id: "apps", label: "Applications (PB)", icon: <CheckCircle size={16} /> },
    { id: "inquiries", label: "Mailbox & Alumni (PB)", icon: <Mail size={16} /> },
    { id: "system", label: "Analytics & Backup", icon: <Database size={16} /> },
  ];

  return (
    <div
      className={`min-h-screen flex transition-colors duration-300 ${
        darkMode ? "bg-slate-950 text-slate-100" : "bg-slate-50 text-slate-900"
      }`}
    >
      {/* Collapsible Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 transition-all duration-300 border-r ${
          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-200"
        } ${sidebarCollapsed ? "w-20" : "w-64"} hidden lg:flex flex-col h-full overflow-y-auto`}
      >
        <div className="p-5 flex items-center justify-between border-b">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="w-9 h-9 rounded-xl bg-slate-800 text-white flex items-center justify-center font-black flex-shrink-0 shadow-md">
              A
            </div>
            {!sidebarCollapsed && (
              <span className="font-black text-sm uppercase tracking-wider text-slate-800 dark:text-slate-100">
                Admin Control
              </span>
            )}
          </div>
          <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="p-1 rounded-lg">
            <ChevronRight
              size={16}
              className={`transform transition ${sidebarCollapsed ? "" : "rotate-180"}`}
            />
          </button>
        </div>

        <nav className="flex-1 p-4 flex flex-col gap-1 text-xs font-bold uppercase tracking-wider">
          {sidebarLinks.map((link) => (
            <button
              key={link.id}
              onClick={() => {
                setActiveTab(link.id);
                setMobileMenuOpen(false);
              }}
              className={`flex items-center gap-3.5 px-4 py-2.5 rounded-xl transition-all duration-200 ${
                activeTab === link.id
                  ? "bg-slate-800 text-white shadow-md shadow-slate-800/20"
                  : "text-slate-500 hover:text-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              }`}
            >
              {link.icon}
              {!sidebarCollapsed && <span>{link.label}</span>}
            </button>
          ))}
        </nav>
      </aside>

      {/* MOBILE MENU */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 bg-black/50 z-40 lg:hidden"
            />
            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              className={`fixed inset-y-0 left-0 w-64 z-50 p-6 flex flex-col gap-6 overflow-y-auto ${
                darkMode ? "bg-slate-900" : "bg-white"
              } lg:hidden shadow-2xl`}
            >
              <div className="flex justify-between items-center">
                <span className="font-black text-sm uppercase tracking-wider">Admin Console</span>
                <button onClick={() => setMobileMenuOpen(false)} className="p-1">
                  <X size={20} />
                </button>
              </div>
              <nav className="flex flex-col gap-1.5 text-xs font-bold uppercase tracking-wider">
                {sidebarLinks.map((link) => (
                  <button
                    key={link.id}
                    onClick={() => {
                      setActiveTab(link.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center gap-3.5 px-4 py-2.5 rounded-xl ${
                      activeTab === link.id
                        ? "bg-slate-800 text-white shadow-md"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {link.icon}
                    <span>{link.label}</span>
                  </button>
                ))}
              </nav>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Main panel */}
      <div
        className={`flex-1 flex flex-col relative z-10 transition-all duration-300 ${
          sidebarCollapsed ? "lg:ml-20" : "lg:ml-64"
        }`}
      >
        <header
          className={`sticky top-0 z-20 backdrop-blur-md border-b transition-colors duration-300 ${
            darkMode ? "bg-slate-950/80 border-slate-800" : "bg-white/80 border-slate-200"
          }`}
        >
          <div className="px-6 h-16 flex items-center justify-between gap-4 max-w-7xl mx-auto w-full">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="p-1.5 border rounded-lg lg:hidden text-slate-500"
              >
                <Menu size={18} />
              </button>
              <div className="hidden sm:flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Admin Panel</span>
                <ChevronRight size={10} />
                <span className="text-slate-800 dark:text-slate-100">{activeTab}</span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => void fetchData()}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-900 border text-slate-500"
                title="Refresh data"
              >
                <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
              </button>
              <button
                onClick={() => setDarkMode(!darkMode)}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-900 border text-slate-500"
              >
                {darkMode ? <Sun size={15} /> : <Moon size={15} />}
              </button>

              <button
                onClick={() => setProfileMenuOpen(!profileMenuOpen)}
                className="flex items-center gap-2 bg-slate-100 dark:bg-slate-900 border pl-2.5 pr-3 py-1.5 rounded-xl text-xs"
              >
                <div className="w-6 h-6 rounded-lg bg-slate-800 text-white flex items-center justify-center font-bold">
                  {(session.user.name || "A")[0]}
                </div>
                <span className="hidden sm:inline font-bold">{session.user.name || session.user.username}</span>
              </button>

              <button
                onClick={() => void signOut()}
                className="p-2 rounded-xl text-red-500 hover:bg-red-50"
                title="Log Out"
              >
                <LogOut size={15} />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 px-6 py-10 max-w-7xl mx-auto w-full relative">
          {successMsg && (
            <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl font-bold text-xs text-center flex items-center justify-center gap-1.5">
              <CheckCircle size={15} />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 text-red-800 rounded-2xl font-bold text-xs text-center flex items-center justify-center gap-1.5">
              <AlertCircle size={15} />
              <span>{errorMsg}</span>
            </div>
          )}

          <AnimatePresence mode="wait">
            {/* TAB: CMS SETTINGS */}
            {activeTab === "cms" && (
              <motion.div
                key="cms"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start"
              >
                <div
                  className={`p-6 rounded-3xl border shadow-xl lg:col-span-2 flex flex-col gap-4 text-xs font-semibold ${
                    darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                  }`}
                >
                  <h4 className="font-extrabold text-sm border-b pb-2 uppercase text-slate-800 dark:text-slate-100">
                    Home Page CMS Content (Firebase Settings)
                  </h4>
                  <form onSubmit={handleSaveSettings} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-slate-600">Welcome Introduction Message</label>
                      <textarea
                        rows={4}
                        required
                        value={welcomeText}
                        onChange={(e) => setWelcomeText(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl resize-none"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-slate-600">Headmaster Desk Message</label>
                      <textarea
                        rows={6}
                        required
                        value={hoiText}
                        onChange={(e) => setHoiText(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl resize-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="bg-slate-800 text-white font-bold py-3 rounded-xl hover:bg-slate-950 transition disabled:opacity-50"
                    >
                      {loading ? "Saving..." : "Save Homepage CMS"}
                    </button>
                  </form>
                </div>

                <div
                  className={`p-6 rounded-3xl border shadow-xl lg:col-span-1 flex flex-col gap-3 text-xs font-semibold ${
                    darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                  }`}
                >
                  <h4 className="font-extrabold text-sm border-b pb-2 uppercase text-slate-800 dark:text-slate-100">
                    Portal Quick Summary
                  </h4>
                  <div className="flex justify-between py-1 border-b">
                    <span>Students Loaded</span>
                    <span className="font-black">{students.length}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span>Faculty Accounts</span>
                    <span className="font-black">{facultyUsers.length}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span>Directory Teachers</span>
                    <span className="font-black">{teachers.length}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span>Notices / Events</span>
                    <span className="font-black">
                      {notices.length} / {events.length}
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span>Attendance / Results</span>
                    <span className="font-black">
                      {attendanceLogs.length} / {resultsList.length}
                    </span>
                  </div>
                </div>
              </motion.div>
            )}

            {/* TAB: STUDENT APPROVAL */}
            {activeTab === "students" && (
              <motion.div
                key="students"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-6"
              >
                <div className="flex justify-between items-center border-b pb-2">
                  <h4 className="font-extrabold text-slate-800 dark:text-slate-100 uppercase text-sm">
                    Student Enrollment Approval & Account Management
                  </h4>
                  {filteredStudents.length > 0 && (
                    <button
                      onClick={() => handleExport(filteredStudents, "students")}
                      className="flex items-center gap-1 bg-slate-800 text-white text-[10px] px-3.5 py-1.5 rounded-lg shadow-sm"
                    >
                      <Download size={13} />
                      <span>Export CSV</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 p-4 bg-slate-100 dark:bg-slate-900 rounded-2xl text-xs font-semibold">
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-500">Search by Name</label>
                    <input
                      type="text"
                      placeholder="Enter student name..."
                      value={searchName}
                      onChange={(e) => setSearchName(e.target.value)}
                      className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-500">Filter by Class</label>
                    <select
                      value={searchClass}
                      onChange={(e) => setSearchClass(e.target.value)}
                      className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl text-slate-800 dark:text-slate-100"
                    >
                      <option value="">All Classes</option>
                      {ALL_CLASSES.map((c) => (
                        <option key={c} value={c}>
                          Class {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-500">Roll Number</label>
                    <input
                      type="text"
                      placeholder="Roll No..."
                      value={searchRoll}
                      onChange={(e) => setSearchRoll(e.target.value)}
                      className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-500">Approval Status</label>
                    <select
                      value={searchStatus}
                      onChange={(e) => setSearchStatus(e.target.value)}
                      className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl text-slate-800 dark:text-slate-100"
                    >
                      <option value="">All Statuses</option>
                      <option value="PENDING">Pending Approval</option>
                      <option value="APPROVED">Approved</option>
                      <option value="REJECTED">Rejected</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-4">
                  {filteredStudents.map((stu) => (
                    <div
                      key={stu.uid}
                      className={`p-5 border rounded-2xl flex flex-col gap-4 text-xs font-semibold shadow-sm ${
                        darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row justify-between sm:items-center border-b pb-3 gap-2 border-slate-100 dark:border-slate-800">
                        <div>
                          <h4 className="font-extrabold text-slate-800 dark:text-slate-100 text-sm">
                            {stu.name}
                          </h4>
                          <p className="text-[10px] text-slate-400 mt-0.5 font-bold uppercase tracking-wider">
                            Username: @{stu.username} • Class {stu.className || "N/A"} • Roll:{" "}
                            {stu.rollNumber || "N/A"} • OTP Verified: {stu.verified ? "Yes" : "No"}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <span
                            className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                              stu.approvalStatus === "APPROVED"
                                ? "bg-emerald-50 text-emerald-700"
                                : stu.approvalStatus === "REJECTED"
                                  ? "bg-red-50 text-red-700"
                                  : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            {stu.approvalStatus}
                          </span>
                          <span
                            className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                              stu.accountStatus === "ACTIVE"
                                ? "bg-blue-50 text-blue-700"
                                : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {stu.accountStatus}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-slate-500">
                        <div>
                          Father/Guardian:{" "}
                          <span className="font-extrabold text-slate-800 dark:text-slate-100">
                            {stu.fatherName || "N/A"}
                          </span>
                        </div>
                        <div>
                          Email:{" "}
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {stu.email}
                          </span>
                        </div>
                        <div>
                          Mobile:{" "}
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {stu.mobile}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl">
                        <div className="flex flex-col gap-1 w-full sm:w-auto">
                          <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                            Decision Remarks
                          </label>
                          <input
                            type="text"
                            placeholder="Optional decision notes..."
                            value={userRemarksMap[stu.uid] ?? ""}
                            onChange={(e) =>
                              setUserRemarksMap((prev) => ({ ...prev, [stu.uid]: e.target.value }))
                            }
                            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 rounded-lg text-xs sm:w-72"
                          />
                        </div>

                        <div className="flex flex-wrap gap-2 w-full sm:w-auto justify-end">
                          {stu.approvalStatus !== "APPROVED" && (
                            <button
                              onClick={() => void handleUserStatusAction(stu.uid, "APPROVE")}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold px-3.5 py-2 rounded-xl flex items-center gap-1"
                            >
                              <CheckCircle size={13} />
                              <span>Approve</span>
                            </button>
                          )}
                          {stu.approvalStatus !== "REJECTED" && (
                            <button
                              onClick={() => void handleUserStatusAction(stu.uid, "REJECT")}
                              className="bg-red-600 hover:bg-red-700 text-white font-extrabold px-3.5 py-2 rounded-xl flex items-center gap-1"
                            >
                              <XCircle size={13} />
                              <span>Reject</span>
                            </button>
                          )}
                          {stu.accountStatus === "ACTIVE" ? (
                            <button
                              onClick={() => void handleUserStatusAction(stu.uid, "DISABLE")}
                              className="bg-slate-700 hover:bg-slate-900 text-white font-extrabold px-3.5 py-2 rounded-xl"
                            >
                              Disable
                            </button>
                          ) : (
                            stu.approvalStatus !== "REJECTED" && (
                              <button
                                onClick={() => void handleUserStatusAction(stu.uid, "REACTIVATE")}
                                className="bg-blue-600 hover:bg-blue-700 text-white font-extrabold px-3.5 py-2 rounded-xl"
                              >
                                Reactivate
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {filteredStudents.length === 0 && (
                    <p className="text-slate-400 text-xs py-12 text-center bg-white dark:bg-slate-900 border border-dashed rounded-2xl">
                      No student accounts found matching these filters.
                    </p>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB: DEDICATED FACULTY APPROVAL */}
            {activeTab === "facultyApprovals" && (
              <motion.div
                key="facultyApprovals"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-6"
              >
                <div className="flex justify-between items-center border-b pb-2">
                  <h4 className="font-extrabold text-slate-800 dark:text-slate-100 uppercase text-sm">
                    Faculty Registration Approval
                  </h4>
                  {filteredFacultyApprovals.length > 0 && (
                    <button
                      onClick={() =>
                        handleExport(
                          filteredFacultyApprovals.map((f) => {
                            const dir = teacherDirectoryByEmpId.get(
                              String(f.employeeId || "").trim().toUpperCase()
                            );
                            return {
                              name: f.name,
                              employeeId: f.employeeId || "",
                              email: f.email,
                              designation: dir?.designation || "",
                              subjects: dir?.subjects || "",
                              verified: f.verified,
                              approvalStatus: f.approvalStatus,
                              accountStatus: f.accountStatus,
                              createdAt: f.createdAt || "",
                            };
                          }),
                          "faculty_approvals"
                        )
                      }
                      className="flex items-center gap-1 bg-slate-800 text-white text-[10px] px-3.5 py-1.5 rounded-lg shadow-sm"
                    >
                      <Download size={13} />
                      <span>Export CSV</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 bg-slate-100 dark:bg-slate-900 rounded-2xl text-xs font-semibold">
                  <div className="flex flex-col gap-1.5 sm:col-span-2">
                    <label className="text-slate-500">Search by Name, Employee ID or Email</label>
                    <input
                      type="text"
                      placeholder="Enter faculty name, EMP ID, or email..."
                      value={facultySearch}
                      onChange={(e) => setFacultySearch(e.target.value)}
                      className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl text-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-500">Approval Status</label>
                    <select
                      value={facultyApprovalFilter}
                      onChange={(e) => setFacultyApprovalFilter(e.target.value)}
                      className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl text-slate-800 dark:text-slate-100"
                    >
                      <option value="PENDING">Pending Approval</option>
                      <option value="APPROVED">Approved</option>
                      <option value="REJECTED">Rejected</option>
                      <option value="">All Statuses</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-4">
                  {filteredFacultyApprovals.map((fac) => {
                    const empKey = String(fac.employeeId || "").trim().toUpperCase();
                    const dirInfo = empKey ? teacherDirectoryByEmpId.get(empKey) : undefined;
                    const isAuthorizedTeacher = Boolean(dirInfo && dirInfo.isActive === true);
                    const registeredDate = fac.createdAt
                      ? new Date(fac.createdAt).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })
                      : "N/A";

                    return (
                      <div
                        key={fac.uid}
                        className={`p-5 border rounded-2xl flex flex-col gap-4 text-xs font-semibold shadow-sm ${
                          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row justify-between sm:items-center border-b pb-3 gap-2">
                          <div>
                            <h4 className="font-extrabold text-sm text-slate-800 dark:text-slate-100">
                              {fac.name}
                            </h4>
                            <p className="text-[10px] text-slate-400 font-bold uppercase mt-0.5">
                              Employee ID: {fac.employeeId || "N/A"} • Registered: {registeredDate}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2 items-center">
                            <span
                              className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                                fac.verified
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : "bg-amber-50 text-amber-700 border border-amber-200"
                              }`}
                            >
                              {fac.verified ? "OTP Verified" : "OTP Pending"}
                            </span>
                            <span
                              className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                                fac.approvalStatus === "APPROVED"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : fac.approvalStatus === "REJECTED"
                                    ? "bg-red-50 text-red-700"
                                    : "bg-amber-50 text-amber-700"
                              }`}
                            >
                              {fac.approvalStatus}
                            </span>
                            <span
                              className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                                fac.accountStatus === "ACTIVE"
                                  ? "bg-blue-50 text-blue-700"
                                  : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              {fac.accountStatus}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-slate-600 dark:text-slate-300">
                          <div>
                            Email:{" "}
                            <span className="font-bold text-slate-800 dark:text-slate-100">
                              {fac.email}
                            </span>
                          </div>
                          <div>
                            Designation / Subject:{" "}
                            <span className="font-bold text-slate-800 dark:text-slate-100">
                              {dirInfo
                                ? `${dirInfo.designation}${dirInfo.subjects ? ` • ${dirInfo.subjects}` : ""}`
                                : "Not found in directory"}
                            </span>
                          </div>
                          <div>
                            Directory Authorization:{" "}
                            <span
                              className={`font-bold ${
                                isAuthorizedTeacher ? "text-emerald-600" : "text-red-600"
                              }`}
                            >
                              {isAuthorizedTeacher
                                ? "Verified Active Staff"
                                : "Not in Active 14 Teachers"}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50 dark:bg-slate-950 p-4 rounded-xl">
                          <div className="flex flex-col gap-1 w-full sm:w-auto">
                            <label className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                              Decision Remarks
                            </label>
                            <input
                              type="text"
                              placeholder="Optional decision notes..."
                              value={userRemarksMap[fac.uid] ?? ""}
                              onChange={(e) =>
                                setUserRemarksMap((prev) => ({ ...prev, [fac.uid]: e.target.value }))
                              }
                              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 rounded-lg text-xs sm:w-72"
                            />
                          </div>

                          <div className="flex flex-wrap gap-2 w-full sm:w-auto justify-end">
                            {fac.approvalStatus !== "APPROVED" && (
                              <button
                                onClick={() => void handleUserStatusAction(fac.uid, "APPROVE")}
                                disabled={!fac.verified || !isAuthorizedTeacher}
                                title={
                                  !fac.verified
                                    ? "OTP verification must be completed before approval"
                                    : !isAuthorizedTeacher
                                      ? "Employee ID must belong to the active authorized teachers"
                                      : "Approve Faculty Account"
                                }
                                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-extrabold px-3.5 py-2 rounded-xl flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle size={13} />
                                <span>Approve</span>
                              </button>
                            )}
                            {fac.approvalStatus !== "REJECTED" && (
                              <button
                                onClick={() => void handleUserStatusAction(fac.uid, "REJECT")}
                                className="bg-red-600 hover:bg-red-700 text-white font-extrabold px-3.5 py-2 rounded-xl flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle size={13} />
                                <span>Reject</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {filteredFacultyApprovals.length === 0 && (
                    <p className="text-slate-400 text-xs py-12 text-center bg-white dark:bg-slate-900 border border-dashed rounded-2xl">
                      No faculty registration applications match the selected filter.
                    </p>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB: FACULTY APPROVAL & CLASS ASSIGNMENT */}
            {activeTab === "faculty" && (
              <motion.div
                key="faculty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-6"
              >
                <div className="flex justify-between items-center border-b pb-2">
                  <h4 className="font-extrabold text-slate-800 dark:text-slate-100 uppercase text-sm">
                    Faculty Account Approvals & Class Assignments
                  </h4>
                  <button
                    onClick={() => handleExport(facultyUsers, "faculty_accounts")}
                    className="flex items-center gap-1 bg-slate-800 text-white text-[10px] px-3.5 py-1.5 rounded-lg"
                  >
                    <Download size={13} />
                    <span>Export CSV</span>
                  </button>
                </div>

                <div className="flex flex-col gap-4">
                  {facultyUsers.map((fac) => {
                    const selectedClasses = facultyClassesMap[fac.uid] || [];
                    return (
                      <div
                        key={fac.uid}
                        className={`p-5 border rounded-2xl flex flex-col gap-4 text-xs font-semibold shadow-sm ${
                          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row justify-between sm:items-center border-b pb-3 gap-2">
                          <div>
                            <h4 className="font-extrabold text-sm">{fac.name}</h4>
                            <p className="text-[10px] text-slate-400 font-bold uppercase">
                              @{fac.username} • Employee ID: {fac.employeeId || "N/A"} • Verified:{" "}
                              {fac.verified ? "Yes" : "No"} • {fac.email} ({fac.mobile})
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <span
                              className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                                fac.approvalStatus === "APPROVED"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : fac.approvalStatus === "REJECTED"
                                    ? "bg-red-50 text-red-700"
                                    : "bg-amber-50 text-amber-700"
                              }`}
                            >
                              {fac.approvalStatus}
                            </span>
                            <span
                              className={`px-2.5 py-1 rounded-full font-bold text-[9px] uppercase ${
                                fac.accountStatus === "ACTIVE"
                                  ? "bg-blue-50 text-blue-700"
                                  : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              {fac.accountStatus}
                            </span>
                          </div>
                        </div>

                        {/* Class Assignments (for approved active faculty) */}
                        {fac.approvalStatus === "APPROVED" && fac.accountStatus === "ACTIVE" && (
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950 p-3.5 rounded-xl">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10px] uppercase font-bold text-slate-500 mr-2">
                                Assigned Classes:
                              </span>
                              {ALL_CLASSES.map((cls) => {
                                const checked = selectedClasses.includes(cls);
                                return (
                                  <label
                                    key={cls}
                                    className={`px-2.5 py-1 rounded-lg border cursor-pointer text-[11px] font-bold ${
                                      checked
                                        ? "bg-school-blue text-white border-school-blue"
                                        : "bg-white dark:bg-slate-900 border-slate-200 text-slate-600"
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      className="hidden"
                                      checked={checked}
                                      onChange={() => {
                                        setFacultyClassesMap((prev) => {
                                          const current = prev[fac.uid] || [];
                                          const next = current.includes(cls)
                                            ? current.filter((c) => c !== cls)
                                            : [...current, cls];
                                          return { ...prev, [fac.uid]: next };
                                        });
                                      }}
                                    />
                                    Class {cls}
                                  </label>
                                );
                              })}
                            </div>
                            <button
                              onClick={() => void handleSaveFacultyClasses(fac.uid)}
                              className="bg-school-blue hover:bg-school-blue-deep text-white font-bold px-3.5 py-1.5 rounded-lg text-xs"
                            >
                              Save Assigned Classes
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap justify-between items-center gap-3">
                          <input
                            type="text"
                            placeholder="Decision remarks..."
                            value={userRemarksMap[fac.uid] ?? ""}
                            onChange={(e) =>
                              setUserRemarksMap((prev) => ({ ...prev, [fac.uid]: e.target.value }))
                            }
                            className="bg-white dark:bg-slate-950 border px-3 py-1.5 rounded-lg text-xs sm:w-72"
                          />
                          <div className="flex gap-2">
                            {fac.approvalStatus !== "APPROVED" && (
                              <button
                                onClick={() => void handleUserStatusAction(fac.uid, "APPROVE")}
                                className="bg-emerald-600 text-white font-bold px-3.5 py-1.5 rounded-lg"
                              >
                                Approve
                              </button>
                            )}
                            {fac.approvalStatus !== "REJECTED" && (
                              <button
                                onClick={() => void handleUserStatusAction(fac.uid, "REJECT")}
                                className="bg-red-600 text-white font-bold px-3.5 py-1.5 rounded-lg"
                              >
                                Reject
                              </button>
                            )}
                            {fac.accountStatus === "ACTIVE" ? (
                              <button
                                onClick={() => void handleUserStatusAction(fac.uid, "DISABLE")}
                                className="bg-slate-700 text-white font-bold px-3.5 py-1.5 rounded-lg"
                              >
                                Disable
                              </button>
                            ) : (
                              fac.approvalStatus !== "REJECTED" && (
                                <button
                                  onClick={() => void handleUserStatusAction(fac.uid, "REACTIVATE")}
                                  className="bg-blue-600 text-white font-bold px-3.5 py-1.5 rounded-lg"
                                >
                                  Reactivate
                                </button>
                              )
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {facultyUsers.length === 0 && (
                    <p className="text-slate-400 text-xs py-12 text-center bg-white dark:bg-slate-900 border border-dashed rounded-2xl">
                      No faculty user accounts registered in Firebase yet.
                    </p>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB: TEACHER DIRECTORY */}
            {activeTab === "staff" && (
              <motion.div
                key="staff"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start"
              >
                <div
                  className={`p-6 rounded-3xl border shadow-xl lg:col-span-1 flex flex-col gap-4 text-xs font-semibold ${
                    darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                  }`}
                >
                  <h4 className="font-extrabold text-sm border-b pb-2 uppercase">
                    Add Public Teacher Directory Entry
                  </h4>
                  <form onSubmit={handleAddTeacher} className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-slate-600">Employee ID</label>
                      <input
                        type="text"
                        required
                        placeholder="E.g. EMP018"
                        value={tEmpId}
                        onChange={(e) => setTEmpId(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-slate-600">Teacher Name</label>
                      <input
                        type="text"
                        required
                        value={tName}
                        onChange={(e) => setTName(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-slate-600">Designation</label>
                      <input
                        type="text"
                        required
                        placeholder="E.g. Assistant Teacher"
                        value={tDesg}
                        onChange={(e) => setTDesg(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2.5 rounded-xl"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-slate-600">Qualification</label>
                      <input
                        type="text"
                        placeholder="E.g. M.Sc, B.Ed"
                        value={tQual}
                        onChange={(e) => setTQual(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2.5 rounded-xl"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-slate-600">Subjects Taught</label>
                      <input
                        type="text"
                        placeholder="E.g. Mathematics"
                        value={tSubj}
                        onChange={(e) => setTSubj(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2.5 rounded-xl"
                      />
                    </div>
                    <button type="submit" className="bg-slate-800 text-white font-bold py-3 rounded-xl mt-2">
                      Save Teacher Profile
                    </button>
                  </form>
                </div>

                <div className="lg:col-span-2 flex flex-col gap-4">
                  <h4 className="font-extrabold text-xs uppercase tracking-wider text-slate-400">
                    Active Public Teacher Directory ({teachers.length})
                  </h4>
                  <div className="flex flex-col gap-4">
                    {teachers.map((item) => (
                      <div
                        key={item.employeeId || item.id}
                        className={`p-4 border rounded-2xl flex justify-between items-center gap-4 ${
                          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                        }`}
                      >
                        <div>
                          <span className="text-[10px] font-mono font-bold text-school-blue">
                            {item.employeeId || item.id}
                          </span>
                          <h4 className="font-black text-slate-800 dark:text-slate-100 text-sm">
                            {item.name}
                          </h4>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            {item.designation} • {item.qualification} • {item.subjects}
                          </p>
                        </div>
                        <button
                          onClick={() =>
                            void handleFirebaseDelete("teachers", item.employeeId || item.id)
                          }
                          className="p-2 border rounded-lg text-red-500 hover:bg-red-50"
                          title="Deactivate teacher directory entry"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                    {teachers.length === 0 && (
                      <p className="text-slate-400 text-xs py-12 text-center bg-white dark:bg-slate-900 border border-dashed rounded-2xl">
                        No teacher directory records found in Firestore.
                      </p>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {/* TAB: NOTICES & EVENTS */}
            {activeTab === "notices" && (
              <motion.div
                key="notices"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-10"
              >
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
                  <div
                    className={`p-6 rounded-3xl border shadow-xl lg:col-span-1 flex flex-col gap-4 text-xs font-semibold ${
                      darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                    }`}
                  >
                    <div className="flex items-center justify-between border-b pb-2">
                      <h4 className="font-extrabold text-sm uppercase">
                        {editingNoticeId ? "Edit Notice Bulletin" : "Create Notice Bulletin"}
                      </h4>
                      {editingNoticeId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoticeId(null);
                            setNoticeTitle("");
                            setNoticeContent("");
                            setNoticePinned(false);
                            setNoticeStatus("Published");
                          }}
                          className="text-[10px] text-slate-500 hover:underline font-bold"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>
                    <form onSubmit={handleCreateNotice} className="flex flex-col gap-3">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Notice Title</label>
                        <input
                          type="text"
                          required
                          value={noticeTitle}
                          onChange={(e) => setNoticeTitle(e.target.value)}
                          className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1.5">
                          <label className="text-slate-600">Category</label>
                          <select
                            value={noticeCat}
                            onChange={(e) => setNoticeCat(e.target.value)}
                            className="bg-white dark:bg-slate-950 border px-2.5 py-2 rounded-xl"
                          >
                            <option value="General Notice">General Notice</option>
                            <option value="Examination Notice">Examination Notice</option>
                            <option value="Class Routine">Class Routine</option>
                            <option value="Holiday Notice">Holiday Notice</option>
                            <option value="Admission Notice">Admission Notice</option>
                            <option value="Result Notice">Result Notice</option>
                            <option value="Circular">Circular</option>
                          </select>
                        </div>
                        <div className="flex flex-col gap-1.5">
                          <label className="text-slate-600">Status</label>
                          <select
                            value={noticeStatus}
                            onChange={(e) => setNoticeStatus(e.target.value as "Published" | "Draft")}
                            className="bg-white dark:bg-slate-950 border px-2.5 py-2 rounded-xl"
                          >
                            <option value="Published">Published</option>
                            <option value="Draft">Draft</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Banner Placement</label>
                        <select
                          value={noticePinned ? "true" : "false"}
                          onChange={(e) => setNoticePinned(e.target.value === "true")}
                          className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl"
                        >
                          <option value="false">Regular Bulletin</option>
                          <option value="true">Pinned Marquee</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Notice Text Details</label>
                        <textarea
                          rows={4}
                          required
                          value={noticeContent}
                          onChange={(e) => setNoticeContent(e.target.value)}
                          className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl resize-none"
                        />
                      </div>
                      <button type="submit" className="bg-slate-800 text-white font-bold py-3 rounded-xl">
                        {editingNoticeId ? "Update Notice" : "Save Notice"}
                      </button>
                    </form>
                  </div>

                  <div className="lg:col-span-2 flex flex-col gap-4">
                    <h4 className="font-extrabold text-xs uppercase tracking-wider text-slate-400">
                      Notices ({notices.length})
                    </h4>
                    <div className="flex flex-col gap-3">
                      {notices.map((item) => (
                        <div
                          key={item.id}
                          className={`p-4 border rounded-2xl flex justify-between items-center gap-4 ${
                            darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                          }`}
                        >
                          <div>
                            <div className="flex gap-2 items-center">
                              <span className="text-[9px] bg-slate-100 dark:bg-slate-800 font-bold px-2 py-0.5 rounded uppercase">
                                {item.category}
                              </span>
                              <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 uppercase">
                                {item.status}
                              </span>
                            </div>
                            <h4 className="font-extrabold mt-2 text-xs">{item.title}</h4>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleStartEditNotice(item)}
                              className="p-2 border rounded-lg text-slate-600"
                              title="Edit Notice"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              onClick={() =>
                                void handleToggleAcademicStatus(
                                  "notices",
                                  item.id,
                                  item.status === "Published" || item.statusCode === "PUBLISHED"
                                    ? "Draft"
                                    : "Published"
                                )
                              }
                              className="px-2.5 py-1 border rounded-lg text-[10px] font-bold"
                            >
                              {item.status === "Published" || item.statusCode === "PUBLISHED"
                                ? "Unpublish"
                                : "Publish"}
                            </button>
                            <button
                              onClick={() => void handleFirebaseDelete("notices", item.id)}
                              className="p-2 border rounded-lg text-red-500"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Events Section */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start border-t pt-8">
                  <div
                    className={`p-6 rounded-3xl border shadow-xl lg:col-span-1 flex flex-col gap-4 text-xs font-semibold ${
                      darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                    }`}
                  >
                    <h4 className="font-extrabold text-sm border-b pb-2 uppercase flex items-center gap-1.5">
                      <Calendar size={15} /> Create School Event
                    </h4>
                    <form onSubmit={handleCreateEvent} className="flex flex-col gap-3">
                      <input
                        type="text"
                        required
                        placeholder="Event title..."
                        value={eventTitle}
                        onChange={(e) => setEventTitle(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl"
                      />
                      <input
                        type="date"
                        required
                        value={eventDate}
                        onChange={(e) => setEventDate(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl"
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <select
                          value={eventCategory}
                          onChange={(e) => setEventCategory(e.target.value as any)}
                          className="bg-white dark:bg-slate-950 border px-2.5 py-2 rounded-xl"
                        >
                          <option value="EVENT">EVENT</option>
                          <option value="EXAM">EXAM</option>
                          <option value="HOLIDAY">HOLIDAY</option>
                          <option value="SPORTS">SPORTS</option>
                        </select>
                        <select
                          value={eventStatus}
                          onChange={(e) => setEventStatus(e.target.value as any)}
                          className="bg-white dark:bg-slate-950 border px-2.5 py-2 rounded-xl"
                        >
                          <option value="PUBLISHED">PUBLISHED</option>
                          <option value="DRAFT">DRAFT</option>
                        </select>
                      </div>
                      <textarea
                        rows={3}
                        placeholder="Event description..."
                        value={eventDesc}
                        onChange={(e) => setEventDesc(e.target.value)}
                        className="bg-white dark:bg-slate-950 border px-3 py-2 rounded-xl resize-none"
                      />
                      <button type="submit" className="bg-slate-800 text-white font-bold py-3 rounded-xl">
                        Save Event
                      </button>
                    </form>
                  </div>

                  <div className="lg:col-span-2 flex flex-col gap-3">
                    <h4 className="font-extrabold text-xs uppercase tracking-wider text-slate-400">
                      School Events ({events.length})
                    </h4>
                    {events.map((ev) => (
                      <div
                        key={ev.id}
                        className={`p-4 border rounded-2xl flex justify-between items-center gap-4 ${
                          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                        }`}
                      >
                        <div>
                          <span className="text-[9px] bg-indigo-50 text-indigo-700 font-bold px-2 py-0.5 rounded uppercase mr-2">
                            {ev.category}
                          </span>
                          <span className="text-[9px] font-bold uppercase text-slate-500">
                            {ev.status} • {new Date(ev.date).toLocaleDateString()}
                          </span>
                          <h4 className="font-extrabold mt-1.5 text-xs">{ev.title}</h4>
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() =>
                              void handleToggleAcademicStatus(
                                "events",
                                ev.id,
                                ev.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED"
                              )
                            }
                            className="px-2.5 py-1 border rounded-lg text-[10px] font-bold"
                          >
                            {ev.status === "PUBLISHED" ? "Draft" : "Publish"}
                          </button>
                          <button
                            onClick={() => void handleFirebaseDelete("events", ev.id)}
                            className="p-2 border rounded-lg text-red-500"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}

            {/* TAB: ROUTINES, HOMEWORK & ASSIGNMENTS */}
            {activeTab === "academics" && (
              <motion.div
                key="academics"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-8"
              >
                <h4 className="font-extrabold uppercase text-sm border-b pb-2">
                  Manage Routines ({routines.length}), Homework ({homeworks.length}) & Assignments ({assignments.length})
                </h4>

                {(
                  [
                    { label: "Routines", key: "routines", list: routines },
                    { label: "Homework", key: "homework", list: homeworks },
                    { label: "Assignments", key: "assignments", list: assignments },
                  ] as const
                ).map((group) => (
                  <div key={group.key} className="flex flex-col gap-3">
                    <h5 className="text-xs font-extrabold uppercase text-slate-500">
                      {group.label} ({group.list.length})
                    </h5>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {group.list.map((item: any) => (
                        <div
                          key={item.id}
                          className={`p-4 border rounded-2xl flex justify-between items-center gap-4 text-xs ${
                            darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                          }`}
                        >
                          <div>
                            <span className="text-[9px] font-bold uppercase text-school-blue">
                              Class {item.className || "All"} • {item.subject || item.type} • {item.status}
                            </span>
                            <h6 className="font-extrabold mt-1">{item.title}</h6>
                            <span className="text-[10px] text-slate-400">
                              By {item.facultyName || "Staff"}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() =>
                                void handleToggleAcademicStatus(
                                  group.key,
                                  item.id,
                                  item.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED"
                                )
                              }
                              className="px-2.5 py-1 border rounded-lg text-[10px] font-bold"
                            >
                              {item.status === "PUBLISHED" ? "Draft" : "Publish"}
                            </button>
                            <button
                              onClick={() => void handleFirebaseDelete(group.key, item.id)}
                              className="p-2 border rounded-lg text-red-500"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      ))}
                      {group.list.length === 0 && (
                        <p className="text-slate-400 text-xs py-6 text-center border border-dashed rounded-2xl md:col-span-2">
                          No {group.label.toLowerCase()} records found.
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </motion.div>
            )}

            {/* TAB: ATTENDANCE & EXAMINATION RESULTS */}
            {activeTab === "records" && (
              <motion.div
                key="records"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-8"
              >
                <div className="flex justify-between items-center border-b pb-2">
                  <h4 className="font-extrabold uppercase text-sm">
                    Attendance & Examination Results Overview
                  </h4>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleExport(attendanceLogs, "attendance_logs")}
                      className="bg-slate-800 text-white text-[10px] px-3 py-1.5 rounded-lg font-bold"
                    >
                      Export Attendance
                    </button>
                    <button
                      onClick={() => handleExport(resultsList, "exam_results")}
                      className="bg-school-blue text-white text-[10px] px-3 py-1.5 rounded-lg font-bold"
                    >
                      Export Results
                    </button>
                  </div>
                </div>

                {/* Examination Results */}
                <div className="flex flex-col gap-3">
                  <h5 className="text-xs font-extrabold uppercase text-slate-500">
                    Examination Results ({resultsList.length})
                  </h5>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {resultsList.map((r) => (
                      <div
                        key={r.id}
                        className={`p-4 border rounded-2xl flex flex-col gap-3 text-xs ${
                          darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                        }`}
                      >
                        <div className="flex justify-between items-start">
                          <div>
                            <span className="text-[9px] font-bold uppercase text-school-blue">
                              {r.examType} • {r.academicSession}
                            </span>
                            <h6 className="font-extrabold text-sm mt-1">
                              {r.studentName} (Class {r.className}, Roll {r.rollNumber || "N/A"})
                            </h6>
                            <p className="text-[10px] text-slate-400">
                              Total: {r.totalMarks}/{r.maxMarks} ({Number(r.percentage).toFixed(1)}%) •
                              Grade: {r.grade ?? "Unset"} • Status: {r.status ?? "Unset"}
                            </p>
                          </div>
                          <button
                            onClick={() => void handleFirebaseDelete("results", r.id)}
                            className="p-2 border rounded-lg text-red-500"
                            title="Admin Delete Result"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="flex gap-2 border-t pt-2">
                          <button
                            onClick={() => void handleResultOverride(r.id, "PASS", r.grade ?? null)}
                            className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]"
                          >
                            Mark PASS
                          </button>
                          <button
                            onClick={() => void handleResultOverride(r.id, "FAIL", r.grade ?? null)}
                            className="px-2.5 py-1 rounded bg-red-50 text-red-700 font-bold text-[10px]"
                          >
                            Mark FAIL
                          </button>
                          <button
                            onClick={() => void handleResultOverride(r.id, null, null)}
                            className="px-2.5 py-1 rounded bg-slate-100 text-slate-600 font-bold text-[10px]"
                          >
                            Clear Grade/Status
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Attendance Logs */}
                <div className="flex flex-col gap-3">
                  <h5 className="text-xs font-extrabold uppercase text-slate-500">
                    Recent Attendance Logs ({attendanceLogs.length})
                  </h5>
                  <div className="border rounded-2xl overflow-hidden bg-white dark:bg-slate-900">
                    <table className="min-w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-800 text-[10px] uppercase font-bold">
                        <tr>
                          <th className="px-4 py-2.5">Date</th>
                          <th className="px-4 py-2.5">Class</th>
                          <th className="px-4 py-2.5">Student</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5">Marked By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {attendanceLogs.slice(0, 30).map((att) => (
                          <tr key={att.id}>
                            <td className="px-4 py-2.5">{att.dateKey}</td>
                            <td className="px-4 py-2.5">Class {att.className}</td>
                            <td className="px-4 py-2.5 font-bold">
                              {att.studentName} (@{att.studentId})
                            </td>
                            <td className="px-4 py-2.5 font-extrabold">{att.status}</td>
                            <td className="px-4 py-2.5 text-slate-400">{att.markedByName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </motion.div>
            )}

            {/* TAB: HYBRID POCKETBASE APPLICATIONS */}
            {activeTab === "apps" && (
              <motion.div
                key="apps"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-6"
              >
                {legacyNotice && (
                  <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                    <ShieldAlert size={15} />
                    <span>{legacyNotice}</span>
                  </div>
                )}
                <div className="flex justify-between items-center border-b pb-2">
                  <h4 className="font-extrabold uppercase text-sm">
                    Student Applications Queue (PocketBase Hybrid)
                  </h4>
                  <button
                    onClick={() => handleExport(applications, "student_applications")}
                    className="flex items-center gap-1 bg-slate-800 text-white text-[10px] px-3.5 py-1.5 rounded-lg"
                  >
                    <Download size={13} />
                    <span>Export CSV</span>
                  </button>
                </div>

                <div className="flex flex-col gap-4">
                  {applications.map((app) => (
                    <div
                      key={app.id}
                      className={`p-5 border rounded-2xl flex flex-col sm:flex-row justify-between sm:items-center gap-4 text-xs font-semibold ${
                        darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                      }`}
                    >
                      <div>
                        <span className="bg-slate-200 text-slate-700 px-2 py-0.5 rounded text-[9px] uppercase font-bold">
                          {app.type}
                        </span>
                        <h4 className="font-extrabold mt-2 text-sm">{app.studentName}</h4>
                        <p className="text-[10px] text-slate-400">ID: {app.studentId}</p>
                      </div>
                      <div className="flex gap-2">
                        {app.status === "PENDING" ? (
                          <>
                            <button
                              onClick={() => void handleAppStatus(app.id, "APPROVED")}
                              className="bg-emerald-600 text-white font-bold px-3 py-1.5 rounded-lg"
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => void handleAppStatus(app.id, "REJECTED")}
                              className="bg-red-600 text-white font-bold px-3 py-1.5 rounded-lg"
                            >
                              Reject
                            </button>
                          </>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full font-bold bg-slate-100">
                            {app.status}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {applications.length === 0 && (
                    <p className="text-slate-400 text-xs py-10 text-center border border-dashed rounded-2xl">
                      No application records loaded.
                    </p>
                  )}
                </div>
              </motion.div>
            )}

            {/* TAB: HYBRID POCKETBASE MAILBOX & ALUMNI */}
            {activeTab === "inquiries" && (
              <motion.div
                key="inquiries"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col gap-6"
              >
                {legacyNotice && (
                  <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-semibold flex items-center gap-2">
                    <ShieldAlert size={15} />
                    <span>{legacyNotice}</span>
                  </div>
                )}
                <div className="flex justify-between items-center border-b pb-2">
                  <h4 className="font-extrabold uppercase text-sm">
                    Public Inquiries ({contacts.length}) & Alumni ({alumni.length})
                  </h4>
                  <button
                    onClick={() => handleExport(contacts, "public_inquiries")}
                    className="flex items-center gap-1 bg-slate-800 text-white text-[10px] px-3.5 py-1.5 rounded-lg"
                  >
                    <Download size={13} />
                    <span>Export Contacts CSV</span>
                  </button>
                </div>

                <div className="flex flex-col gap-3">
                  {contacts.map((con) => (
                    <div
                      key={con.id}
                      className={`p-4 border rounded-2xl text-xs ${
                        darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                      }`}
                    >
                      <h5 className="font-black">
                        {con.name} ({con.email})
                      </h5>
                      <p className="text-slate-500 mt-1">{con.message}</p>
                    </div>
                  ))}
                  {alumni.map((al) => (
                    <div
                      key={al.id}
                      className={`p-4 border rounded-2xl flex justify-between items-center text-xs ${
                        darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                      }`}
                    >
                      <div>
                        <h5 className="font-black">
                          {al.name} (Batch {al.batchYear})
                        </h5>
                        <p className="text-slate-400">
                          {al.profession} • {al.status}
                        </p>
                      </div>
                      {al.status === "PENDING" && (
                        <button
                          onClick={() => void handleAlumniStatus(al.id, "APPROVED")}
                          className="bg-emerald-600 text-white font-bold px-3 py-1 rounded-lg"
                        >
                          Approve Alumni
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </motion.div>
            )}

            {/* TAB: SYSTEM ANALYTICS & BACKUP */}
            {activeTab === "system" && (
              <motion.div
                key="system"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="grid grid-cols-1 md:grid-cols-3 gap-8"
              >
                <div
                  className={`p-6 rounded-3xl border shadow-xl flex flex-col gap-4 ${
                    darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                  }`}
                >
                  <Database size={24} className="text-indigo-500" />
                  <h4 className="font-black text-sm">Export JSON Snapshot</h4>
                  <button
                    onClick={handleDBBackup}
                    className="bg-slate-800 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5"
                  >
                    <Download size={13} />
                    <span>Download Snapshot</span>
                  </button>
                </div>

                <div
                  className={`p-6 rounded-3xl border shadow-xl flex flex-col gap-4 ${
                    darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                  }`}
                >
                  <RefreshCw size={24} className="text-emerald-500" />
                  <h4 className="font-black text-sm">Live Data Sync</h4>
                  <p className="text-[11px] text-slate-500">Status: {cacheStatus}</p>
                  <button
                    onClick={() => void handleRefreshAll()}
                    className="bg-slate-800 text-white font-extrabold text-xs px-4 py-2.5 rounded-xl"
                  >
                    Sync Now
                  </button>
                </div>

                <div
                  className={`p-6 rounded-3xl border shadow-xl flex flex-col gap-4 ${
                    darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100"
                  }`}
                >
                  <BarChart3 size={24} className="text-amber-500" />
                  <h4 className="font-black text-sm">Firebase Collection Counts</h4>
                  <div className="text-xs font-bold flex flex-col gap-1">
                    <span>Notices: {notices.length}</span>
                    <span>Events: {events.length}</span>
                    <span>Results: {resultsList.length}</span>
                    <span>Attendance: {attendanceLogs.length}</span>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
