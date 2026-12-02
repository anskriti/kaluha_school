"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as zod from "zod";
import { motion, AnimatePresence } from "framer-motion";
import { User, Mail, Phone, Lock, ArrowRight, ShieldCheck, CheckCircle, AlertCircle } from "lucide-react";

const VALID_CLASS_CODES = ["V", "VI", "VII", "VIII", "IX", "X"] as const;

// Schema for registration validation
const registerSchema = zod.object({
  name: zod.string().min(3, "Full name must be at least 3 characters"),
  fatherName: zod.string().optional().or(zod.literal("")),
  className: zod.string().optional().or(zod.literal("")),
  rollNumber: zod.string().optional().or(zod.literal("")),
  dob: zod.string().optional().or(zod.literal("")),
  username: zod.string().min(3, "Username must be at least 3 characters").regex(/^[a-zA-Z0-9_]+$/, "Username can only contain letters, numbers, and underscores"),
  email: zod.string().email("Invalid email address"),
  mobile: zod.string().regex(/^[0-9]{10}$/, "Mobile number must be exactly 10 digits"),
  password: zod.string().min(8, "Password must be at least 8 characters"),
  confirmPassword: zod.string().min(8, "Confirm password must be at least 8 characters"),
  role: zod.enum(["STUDENT", "FACULTY"]),
  otpChannel: zod.enum(["EMAIL", "MOBILE"]),
  selectedTeacherId: zod.string().optional().or(zod.literal("")),
  employeeId: zod.string().optional().or(zod.literal(""))
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"]
}).superRefine((data, ctx) => {
  if (data.role === "STUDENT") {
    if (!data.fatherName || data.fatherName.length < 3) {
      ctx.addIssue({
        code: zod.ZodIssueCode.custom,
        message: "Father's/Guardian's name is required for students",
        path: ["fatherName"]
      });
    }
    if (!data.className || !VALID_CLASS_CODES.includes(data.className as (typeof VALID_CLASS_CODES)[number])) {
      ctx.addIssue({
        code: zod.ZodIssueCode.custom,
        message: "Please select a valid class (Class V to X)",
        path: ["className"]
      });
    }
    if (!data.dob) {
      ctx.addIssue({
        code: zod.ZodIssueCode.custom,
        message: "Date of birth is required for students",
        path: ["dob"]
      });
    }
  } else if (data.role === "FACULTY") {
    if (!data.selectedTeacherId && !data.employeeId) {
      ctx.addIssue({
        code: zod.ZodIssueCode.custom,
        message: "Please select your name or enter your Employee ID",
        path: ["selectedTeacherId"]
      });
    }
  }
});

type RegisterForm = zod.infer<typeof registerSchema>;

interface TeacherOption {
  id: string;
  employeeId?: string;
  name: string;
  designation: string;
}

export default function RegisterPage() {
  const [step, setStep] = useState(1); // 1: Details, 2: OTP, 3: Success
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [registeredUsername, setRegisteredUsername] = useState("");
  const [registeredEmail, setRegisteredEmail] = useState("");
  const [registeredMobile, setRegisteredMobile] = useState("");
  const [registeredChannel, setRegisteredChannel] = useState<"EMAIL" | "MOBILE">("EMAIL");
  const [channelAvailability, setChannelAvailability] = useState<{ EMAIL: boolean; MOBILE: boolean } | null>(null);
  const [enteredOtp, setEnteredOtp] = useState("");
  const [officialTeachers, setOfficialTeachers] = useState<TeacherOption[]>([]);

  const { register, handleSubmit, watch, setValue, formState: { errors } } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    defaultValues: { role: "STUDENT", otpChannel: "EMAIL", className: "" }
  });

  const role = watch("role", "STUDENT");
  const otpChannel = watch("otpChannel", "EMAIL");
  const selectedTeacherId = watch("selectedTeacherId");

  // Fetch official active teachers & live OTP channel availability
  const [loadingTeachers, setLoadingTeachers] = useState(false);
  useEffect(() => {
    setLoadingTeachers(true);
    fetch("/api/firebase-auth/teachers?limit=50")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && Array.isArray(data.data)) {
          setOfficialTeachers(data.data);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingTeachers(false));

    fetch("/api/firebase-auth/register")
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.channels) {
          setChannelAvailability(data.channels);
          if (!data.channels.EMAIL && data.channels.MOBILE) {
            setValue("otpChannel", "MOBILE");
          }
        }
      })
      .catch(() => {});
  }, [setValue]);

  // Auto-fill full name and employeeId when a teacher selects their profile
  useEffect(() => {
    if (role === "FACULTY" && selectedTeacherId && selectedTeacherId !== "") {
      const match = officialTeachers.find(
        (t) => t.employeeId === selectedTeacherId || t.id === selectedTeacherId
      );
      if (match) {
        setValue("name", match.name);
        setValue("employeeId", match.employeeId || match.id);
      }
    }
  }, [role, selectedTeacherId, officialTeachers, setValue]);

  const onRegisterSubmit = async (data: RegisterForm) => {
    setLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const resolvedEmployeeId =
        data.role === "FACULTY"
          ? (data.employeeId || data.selectedTeacherId || "").trim()
          : undefined;

      const res = await fetch("/api/firebase-auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: data.name,
          fatherName: data.fatherName,
          className: data.className,
          rollNumber: data.rollNumber,
          dob: data.dob,
          username: data.username,
          email: data.email,
          mobile: data.mobile,
          password: data.password,
          role: data.role,
          otpChannel: data.otpChannel,
          employeeId: resolvedEmployeeId,
        })
      });
      const result = await res.json();
      if (result.success) {
        setRegisteredUsername(result.username || data.username);
        setRegisteredEmail(data.email);
        setRegisteredMobile(data.mobile);
        setRegisteredChannel(result.otpChannel === "MOBILE" ? "MOBILE" : "EMAIL");
        setInfoMessage(
          result.message || "Verification OTP sent. Enter the 6-digit code to verify your account."
        );
        setStep(2);
      } else {
        setError(result.error || "Registration failed.");
      }
    } catch {
      setError("Failed to register. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const onVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await fetch("/api/firebase-auth/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: registeredUsername,
          otp: enteredOtp
        })
      });
      const result = await res.json();
      if (result.success) {
        setInfoMessage(
          result.message ||
            "OTP verification complete. Your account remains pending until approved by the School Administrator."
        );
        setStep(3);
      } else {
        setError(result.error || "OTP verification failed.");
      }
    } catch {
      setError("OTP verification failed.");
    } finally {
      setLoading(false);
    }
  };

  const onResendOtp = async () => {
    setResending(true);
    setError(null);
    setInfoMessage(null);
    try {
      const res = await fetch("/api/firebase-auth/register/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: registeredUsername,
          email: registeredEmail,
          mobile: registeredMobile,
          otpChannel: registeredChannel,
        }),
      });
      const result = await res.json();
      if (result.success) {
        setInfoMessage(result.message || "A fresh OTP challenge has been issued.");
      } else {
        setError(result.error || "Unable to resend OTP.");
      }
    } catch {
      setError("Failed to request a new OTP.");
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center py-20 px-4 relative min-h-[85vh]">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(19,64,116,0.08)_0%,transparent_70%)] pointer-events-none" />

      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5 }}
        className="w-full max-w-lg p-8 rounded-3xl glass-panel shadow-2xl border border-white bg-white/70 relative z-10"
      >
        {/* Header */}
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-full overflow-hidden bg-white border-2 border-school-blue mx-auto mb-4 flex items-center justify-center shadow-md">
            <img
              src="https://school.banglarshiksha.gov.in/sms/templates/uploads/ws/31425/31776.jpg"
              alt="Logo"
              className="w-full h-full object-cover"
              onError={(e) => {
                (e.target as HTMLElement).style.display = "none";
              }}
            />
            <span className="text-school-blue-deep font-bold text-xs">KJHS</span>
          </div>
          <h2 className="font-extrabold text-xl text-school-blue-deep uppercase tracking-wide">
            Portal Registration
          </h2>
          <p className="text-slate-500 text-xs font-bold uppercase tracking-widest mt-1">
            Create Student or Faculty Account
          </p>
        </div>

        {error && (
          <div className="mb-5 p-3 border border-red-200 bg-red-50 text-red-700 text-xs font-semibold rounded-xl flex items-center gap-2">
            <AlertCircle size={15} className="flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <AnimatePresence mode="wait">
          {step === 1 && (
            <motion.div
              key="step1"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
            >
              <form onSubmit={handleSubmit(onRegisterSubmit)} className="flex flex-col gap-4 text-xs font-semibold">
                {/* Role Select (Moved to Top) */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-slate-600">Account Type / Role</label>
                  <select
                    {...register("role")}
                    className="bg-white border border-slate-200 px-3.5 py-2.5 rounded-xl focus:outline-none focus:border-school-blue w-full"
                  >
                    <option value="STUDENT">Student Profile</option>
                    <option value="FACULTY">Faculty / Teacher Profile</option>
                  </select>
                </div>

                {role === "FACULTY" && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex flex-col gap-4"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Name selection from dropdown */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Select Your Official Name</label>
                        <select
                          {...register("selectedTeacherId")}
                          disabled={loadingTeachers}
                          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                        >
                          <option value="">{loadingTeachers ? "Loading staff..." : "-- Choose Name --"}</option>
                          {officialTeachers.map((t) => (
                            <option key={t.employeeId || t.id} value={t.employeeId || t.id}>
                              {t.name} ({t.designation})
                            </option>
                          ))}
                        </select>
                        {errors.selectedTeacherId && <p className="text-red-500 text-[10px] mt-0.5">{errors.selectedTeacherId.message}</p>}
                      </div>

                      {/* Employee ID */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Or Enter Employee ID</label>
                        <input
                          type="text"
                          {...register("employeeId")}
                          placeholder="E.g. EMP001"
                          className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                        />
                      </div>
                    </div>
                  </motion.div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Full Name */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-600">Full Name</label>
                    <div className="relative">
                      <input
                        type="text"
                        {...register("name")}
                        placeholder="Enter full name"
                        className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                      />
                      <User size={14} className="absolute left-3.5 top-3.5 text-slate-400" />
                    </div>
                    {errors.name && <p className="text-red-500 text-[10px] mt-0.5">{errors.name.message}</p>}
                  </div>

                  {/* Username */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-600">Username (Unique)</label>
                    <div className="relative">
                      <input
                        type="text"
                        {...register("username")}
                        placeholder="Enter username"
                        className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                      />
                      <User size={14} className="absolute left-3.5 top-3.5 text-slate-400" />
                    </div>
                    {errors.username && <p className="text-red-500 text-[10px] mt-0.5">{errors.username.message}</p>}
                  </div>
                </div>

                {/* CONDITIONAL STUDENT REGISTRATION INPUTS */}
                {role === "STUDENT" && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex flex-col gap-4"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Father's Name */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Father&apos;s / Guardian&apos;s Name</label>
                        <input
                          type="text"
                          {...register("fatherName")}
                          placeholder="Enter father's name"
                          className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                        />
                        {errors.fatherName && <p className="text-red-500 text-[10px] mt-0.5">{errors.fatherName.message}</p>}
                      </div>

                      {/* DOB */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Date of Birth</label>
                        <input
                          type="date"
                          {...register("dob")}
                          className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                        />
                        {errors.dob && <p className="text-red-500 text-[10px] mt-0.5">{errors.dob.message}</p>}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Class selection */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Enrollment Class (Mandatory)</label>
                        <select
                          {...register("className")}
                          className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                        >
                          <option value="">Select Class</option>
                          <option value="V">Class V</option>
                          <option value="VI">Class VI</option>
                          <option value="VII">Class VII</option>
                          <option value="VIII">Class VIII</option>
                          <option value="IX">Class IX</option>
                          <option value="X">Class X</option>
                        </select>
                        {errors.className && <p className="text-red-500 text-[10px] mt-0.5">{errors.className.message}</p>}
                      </div>

                      {/* Roll number (optional) */}
                      <div className="flex flex-col gap-1.5">
                        <label className="text-slate-600">Roll Number (Optional)</label>
                        <input
                          type="text"
                          {...register("rollNumber")}
                          placeholder="E.g. 15"
                          className="w-full px-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                        />
                      </div>
                    </div>
                  </motion.div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Email */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-600">Email Address</label>
                    <div className="relative">
                      <input
                        type="email"
                        {...register("email")}
                        placeholder="Enter email address"
                        className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                      />
                      <Mail size={14} className="absolute left-3.5 top-3.5 text-slate-400" />
                    </div>
                    {errors.email && <p className="text-red-500 text-[10px] mt-0.5">{errors.email.message}</p>}
                  </div>

                  {/* Mobile */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-600">Mobile Number (10 digits)</label>
                    <div className="relative">
                      <input
                        type="tel"
                        {...register("mobile")}
                        placeholder="Enter phone number"
                        className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                      />
                      <Phone size={14} className="absolute left-3.5 top-3.5 text-slate-400" />
                    </div>
                    {errors.mobile && <p className="text-red-500 text-[10px] mt-0.5">{errors.mobile.message}</p>}
                  </div>
                </div>

                {/* Verification Method Selector: Email OR Mobile OTP */}
                <div className="flex flex-col gap-2">
                  <label className="text-slate-600">Verification Method (Choose Email OR Mobile OTP)</label>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setValue("otpChannel", "EMAIL")}
                      className={`p-3 rounded-xl border text-left flex items-center gap-3 transition cursor-pointer ${
                        otpChannel === "EMAIL"
                          ? "border-school-blue bg-school-blue/5 text-school-blue-deep ring-1 ring-school-blue"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <Mail size={16} className="flex-shrink-0" />
                      <div>
                        <span className="font-extrabold block text-xs">Email OTP</span>
                        <span className="text-[10px] text-slate-400">
                          {channelAvailability
                            ? channelAvailability.EMAIL
                              ? "Send 6-digit code to Email"
                              : "Requires server email setup"
                            : "Verify via registered Email"}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setValue("otpChannel", "MOBILE")}
                      className={`p-3 rounded-xl border text-left flex items-center gap-3 transition cursor-pointer ${
                        otpChannel === "MOBILE"
                          ? "border-school-blue bg-school-blue/5 text-school-blue-deep ring-1 ring-school-blue"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <Phone size={16} className="flex-shrink-0" />
                      <div>
                        <span className="font-extrabold block text-xs">Mobile SMS OTP</span>
                        <span className="text-[10px] text-slate-400">
                          {channelAvailability
                            ? channelAvailability.MOBILE
                              ? "Send 6-digit SMS to Mobile"
                              : "Requires server SMS setup"
                            : "Verify via 10-digit Mobile"}
                        </span>
                      </div>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Password */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-600">Password</label>
                    <div className="relative">
                      <input
                        type="password"
                        {...register("password")}
                        placeholder="••••••"
                        className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                      />
                      <Lock size={14} className="absolute left-3.5 top-3.5 text-slate-400" />
                    </div>
                    {errors.password && <p className="text-red-500 text-[10px] mt-0.5">{errors.password.message}</p>}
                  </div>

                  {/* Confirm Password */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-slate-600">Confirm Password</label>
                    <div className="relative">
                      <input
                        type="password"
                        {...register("confirmPassword")}
                        placeholder="••••••"
                        className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-school-blue"
                      />
                      <Lock size={14} className="absolute left-3.5 top-3.5 text-slate-400" />
                    </div>
                    {errors.confirmPassword && <p className="text-red-500 text-[10px] mt-0.5">{errors.confirmPassword.message}</p>}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="bg-school-blue hover:bg-school-blue-deep text-white font-bold py-3.5 rounded-xl transition duration-300 shadow-md flex items-center justify-center gap-1.5 mt-2 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                >
                  <span>{loading ? "Registering..." : "Send Verification OTP"}</span>
                  <ArrowRight size={14} />
                </button>
              </form>
            </motion.div>
          )}

          {step === 2 && (
            <motion.div
              key="step2"
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
            >
              <div className="mb-6 p-4 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold rounded-2xl flex flex-col gap-2">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck size={16} className="text-amber-600" />
                  <span>Verification Challenge Issued</span>
                </span>
                <p className="text-[11px] text-amber-700 leading-relaxed">
                  {infoMessage ||
                    "Please enter the 6-digit verification OTP sent to your registered contact. Valid for 5 minutes."}
                </p>
              </div>

              <form onSubmit={onVerifyOtp} className="flex flex-col gap-4 text-xs font-semibold">
                <div className="flex flex-col gap-1.5">
                  <label className="text-slate-600">Enter 6-Digit OTP</label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="E.g. 123456"
                    value={enteredOtp}
                    onChange={(e) => setEnteredOtp(e.target.value)}
                    className="bg-white border border-slate-200 px-3.5 py-2.5 rounded-xl text-center text-lg font-black tracking-widest focus:outline-none focus:border-school-blue"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="bg-school-blue hover:bg-school-blue-deep text-white font-bold py-3.5 rounded-xl transition duration-300 shadow-md flex items-center justify-center gap-1.5 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                >
                  <span>{loading ? "Verifying..." : "Verify OTP & Submit Registration"}</span>
                  <ArrowRight size={14} />
                </button>

                <button
                  type="button"
                  disabled={resending}
                  onClick={onResendOtp}
                  className="text-school-blue hover:underline font-bold text-xs py-1 disabled:opacity-50"
                >
                  {resending ? "Resending OTP..." : "Didn't receive code? Resend OTP"}
                </button>
              </form>
            </motion.div>
          )}

          {step === 3 && (
            <motion.div
              key="step3"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="text-center flex flex-col items-center gap-4 py-6"
            >
              <CheckCircle size={48} className="text-emerald-500" />
              <h3 className="font-extrabold text-slate-800 text-lg">
                Registration Submitted!
              </h3>
              <p className="text-xs text-slate-500 font-medium max-w-sm leading-relaxed">
                {infoMessage ||
                  "OTP verification complete. Your account remains pending until approved by the School Administrator."}
              </p>
              <Link
                href="/login"
                className="bg-school-gold hover:bg-school-gold-dark text-school-blue-deep font-bold text-xs px-6 py-3 rounded-xl transition duration-300 shadow-md hover:scale-105"
              >
                Go to Login Portal
              </Link>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mt-8 border-t border-slate-100 pt-5 text-center text-xs text-slate-500 font-semibold">
          Already have a portal account?{" "}
          <Link href="/login" className="text-school-blue hover:underline font-bold">
            Sign In
          </Link>
        </div>
      </motion.div>
    </div>
  );
}
