import mongoose from "mongoose";

// ─── Permission Registry ──────────────────────────────────────────────────────
// All available permissions in the system. Used for validation & UI rendering.
export const ALL_PERMISSIONS = [
  // User management
  "user.view",
  "user.create",
  "user.edit",
  "user.delete",
  "user.manage",

  // Role management
  "role.view",
  "role.create",
  "role.edit",
  "role.delete",

  // Book management
  "book.view",
  "book.create",
  "book.edit",
  "book.delete",
  "book.manage",

  "checkin.self",
  "checkin.manage",

  // Seat management
  "seat.view",
  "seat.create",
  "seat.edit",
  "seat.delete",
  "seat.manage",

  // Reservation
  "reservation.view",
  "reservation.view.all",

  "reservation.create",

  "reservation.cancel",
  "reservation.extend",
  "reservation.reschedule",

  "reservation.approve",
  "reservation.reject",

  "reservation.manage",

  // Exam (for teachers)
  "exam.view",
  "exam.create",
  "exam.edit",
  "exam.grade",

  // Labs (Coding / Design / Linux Terminal / Networking / Windows)
  // Gates access to /api/labs/* — separate from `exam.*` because a lab can
  // be practiced standalone (StudentLabsPage) outside of any exam context.
  "lab.access",  // can open a lab and run code / use the terminal
  "lab.view",    // can see lab submissions (read-only, e.g. librarian audit)
  "lab.create",  // can author lab questions (teacher-side QuestionEditor)
  "lab.edit",    // can edit existing lab questions
  "lab.grade",   // can manually grade essay/design/terminal submissions
  "lab.manage",  // full control: monitor active Docker sessions, force-stop, etc.

  // Analytics
  "analytics.view",

  // QR
  "qr.view",
  "qr.scan",
  "qr.manage",

  // University students
  "university.view",
  "university.manage",

  // Reports
  "report.view",
  "report.generate",

  // Settings
  "settings.view",
  "settings.manage",
];

// ─── Default Permissions per Role ────────────────────────────────────────────
export const DEFAULT_ROLE_PERMISSIONS = {
  admin: ALL_PERMISSIONS, // Admin has everything

  librarian: [
    "book.view",
    "book.create",
    "book.edit",
    "book.manage",
    "seat.view",
    "seat.manage",
    "reservation.view",
    "reservation.approve",
    "reservation.reject",
    "reservation.manage",
    "qr.scan",
    "university.view",
    "analytics.view",
    "book.view",
    "exam.view",
    "exam.create",
    "exam.edit",
    "exam.grade",
    "lab.view", // audit/read-only visibility into lab activity, not run access
    "reservation.view",
    "reservation.create",
    "analytics.view",
  ],

  authority: [
    "university.view",
    "university.manage",
  ],

  teacher: [
    "book.view",
    "exam.view",
    "exam.create",
    "exam.edit",
    "exam.grade",
    "lab.access",
    "lab.create",
    "lab.edit",
    "lab.grade",
    "lab.manage",
    "reservation.view",
    "reservation.create",
    "analytics.view",
  ],

  student: [
    "book.view",
    "reservation.view",
    "reservation.create",
    "seat.view",
    "qr.scan",
    "book.view",

    "seat.view",

    "reservation.view",
    "reservation.create",
    "reservation.cancel",
    "reservation.extend",
    "reservation.reschedule",

    "lab.access", // students may open labs and run code, nothing more

    "qr.view",
    "qr.scan",

  ],

  // Read-only role for visitors without a full account. Deletable —
  // it's just a convenience seed, not load-bearing like admin/student.
  guest: [
    "book.view",
    "seat.view",
    "qr.view",
  ],
};

// ─── Role Schema ──────────────────────────────────────────────────────────────
// NOTE: `name` used to be locked to a fixed enum (admin/librarian/teacher/student).
// That's been relaxed to a format check so admins can create custom roles
// (e.g. "guest", "moderator") from the UI. Only the *format* of the name is
// validated here — uniqueness is enforced by the `unique: true` index below,
// and the controller layer (createRole) gives a friendly duplicate-name error
// before hitting the DB constraint.
const RoleSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Role name is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[a-z][a-z0-9_]{1,29}$/,
        "Role name must be lowercase letters, numbers, or underscores (2-30 chars), starting with a letter",
      ],
    },

    label: {
      // Display name (e.g. "Librarian" vs internal "librarian")
      type: String,
      trim: true,
    },

    description: {
      type: String,
      default: "",
      trim: true,
    },

    permissions: {
      type: [String],
      default: [],
      validate: {
        validator: (perms) => perms.every((p) => ALL_PERMISSIONS.includes(p)),
        message: "One or more permissions are invalid",
      },
    },

    isSystem: {
      // System roles (admin, student) cannot be deleted, because the app
      // depends on them existing (admin = who can administer the system,
      // student = fallback role for users whose role gets removed).
      // Librarian / teacher / guest / any custom role are NOT system roles
      // and CAN be deleted by an admin.
      type: Boolean,
      default: false,
    },

    color: {
      // Used in UI badge rendering
      type: String,
      default: "#22c55e",
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// ─── Virtuals ─────────────────────────────────────────────────────────────────
RoleSchema.virtual("userCount", {
  ref: "User",
  localField: "name",
  foreignField: "role",
  count: true,
});

// ─── Static: Seed defaults ────────────────────────────────────────────────────
RoleSchema.statics.seedDefaults = async function () {
  const seeds = [
    {
      name: "admin",
      label: "Admin",
      description: "Full system access",
      permissions: DEFAULT_ROLE_PERMISSIONS.admin,
      isSystem: true, // protected — cannot be deleted
      color: "#ef4444",
    },
    {
      name: "librarian",
      label: "Librarian",
      description: "Manages books, seats, and reservations",
      permissions: DEFAULT_ROLE_PERMISSIONS.librarian,
      isSystem: false, // deletable
      color: "#3b82f6",
    },
    {
      name: "teacher",
      label: "Teacher",
      description: "Can create and grade exams, view books",
      permissions: DEFAULT_ROLE_PERMISSIONS.teacher,
      isSystem: false, // deletable
      color: "#f59e0b",
    },
    {
      name: "student",
      label: "Student",
      description: "Default role for university students",
      permissions: DEFAULT_ROLE_PERMISSIONS.student,
      isSystem: true, // protected — this is the fallback role, cannot be deleted
      color: "#22c55e",
    },
    {
      name: "guest",
      label: "Guest",
      description: "Read-only access for visitors without a full account",
      permissions: DEFAULT_ROLE_PERMISSIONS.guest,
      isSystem: false, // deletable
      color: "#94a3b8",
    },
    {
      name: "authority",
      label: "Authority",
      description: "Verifies university accounts",
      permissions: DEFAULT_ROLE_PERMISSIONS.authority,
      isSystem: false,
      color: "#8b5cf6",
    },
  ];

  for (const seed of seeds) {
    await this.findOneAndUpdate({ name: seed.name }, seed, {
      upsert: true,
      returnDocument: "after",
      setDefaultsOnInsert: true,
    });
  }

  console.log("✅ Default roles seeded");
};

export const Role = mongoose.model("Role", RoleSchema);
export default Role;