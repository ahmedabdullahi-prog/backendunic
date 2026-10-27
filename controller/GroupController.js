import Group from "../model/Group.js";
import Department from "../model/Department.js";
import Course from "../model/course.js";
import User from "../model/User.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { ensureUserGroups } from "../services/groupProvisioning.js";
import { logAction } from "../middleware/groupPermissions.js";

const USER_POPULATE = "name photo role department universityId studentId semester office";

const formatGroup = async (group, alreadyPopulated = false) => {
  if (!group?._id) return group;
  const populated = alreadyPopulated
    ? group
    : await Group.findById(group._id).populate("members.user", USER_POPULATE).lean();
  if (!populated) return group;
  const members = await Promise.all(
    (populated.members ?? []).map(async (m) => ({ ...m, user: m?.user ? await enrichAuthor(m.user) : null }))
  );
  return { ...populated, members, memberCount: members.filter((member) => member.user).length };
};

/**
 * Sidebar. Group visibility is role-driven purely from which groups the user is actually a
 * member of (set by ensureUserGroups) — students are simply never added to teacher_group,
 * so there is no separate "hide from students" filter to get wrong here.
 *   Student:        UNISO Community, Department, Class, Course, Semester
 *   Teacher:        UNISO Community, Teacher Group, Department, Class, Course (no Semester)
 *   Administrator:  everything (auto group_admin on all official groups)
 */
export const getMyGroups = async (req, res) => {
  try {
    await ensureUserGroups(req.user);

    const groups = await Group.find({ "members.user": req.user._id })
      .populate("members.user", USER_POPULATE)
      .sort({ name: 1 })
      .lean();
    const formatted = await Promise.all(groups.map((group) => formatGroup(group, true)));

    res.json({
      success: true,
      groups: {
        university: formatted.filter((g) => g.type === "university"),
        department: formatted.filter((g) => g.type === "department"),
        semester: formatted.filter((g) => g.type === "semester"),
        teacherGroups: formatted.filter((g) => g.type === "teacher_group"),
        courses: formatted.filter((g) => g.type === "course"),
        classes: formatted.filter((g) => g.type === "class"),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load your groups", error: err.message });
  }
};

export const getGroup = async (req, res) => {
  try {
    const formatted = await formatGroup(req.group); // req.group set by requireActiveMembership
    res.json({ success: true, group: formatted, membership: req.membership || null });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load group", error: err.message });
  }
};

export const searchGroups = async (req, res) => {
  try {
    const { q } = req.query;
    if (!q?.trim()) return res.json({ success: true, groups: [] });

    await ensureUserGroups(req.user);
    const escaped = q.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const groups = await Group.find({
      "members.user": req.user._id,
      name: { $regex: escaped, $options: "i" },
    })
      .limit(20)
      .populate("members.user", USER_POPULATE)
      .lean();

    res.json({ success: true, groups: await Promise.all(groups.map((group) => formatGroup(group, true))) });
  } catch (err) {
    res.status(500).json({ success: false, message: "Search failed", error: err.message });
  }
};

/** Members tab: view profile/role/department/office, search, admins listed first. */
export const getGroupMembers = async (req, res) => {
  try {
    const search = (req.query.q || "").trim().toLowerCase();
    let members = req.group.members;

    const populated = await Group.findById(req.group._id).populate("members.user", USER_POPULATE).lean();
    members = await Promise.all(populated.members.map(async (m) => ({ ...m, user: await enrichAuthor(m.user) })));

    if (search) {
      members = members.filter((m) => m.user?.name?.toLowerCase().includes(search));
    }

    const rank = { group_admin: 0, announcement_admin: 1, null: 2 };
    members.sort((a, b) => (rank[a.adminLevel] ?? 2) - (rank[b.adminLevel] ?? 2));

    res.json({ success: true, members });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to fetch members", error: err.message });
  }
};

/** Info tab — read for everyone, edit restricted to group_admin (requireGroupAdmin on the route). */
export const updateGroupInfo = async (req, res) => {
  try {
    const { description, purpose, rules } = req.body;
    // NOTE: spec keeps Group Name/type/department fixed by the provisioning system — only
    // descriptive fields are editable, and only by Group Administrators.
    if (description !== undefined) req.group.description = description;
    if (purpose !== undefined) req.group.purpose = purpose;
    if (rules !== undefined) req.group.rules = rules;
    await req.group.save();

    await logAction({ req, groupId: req.group._id, action: "update_group_settings", details: req.body });

    res.json({ success: true, group: await formatGroup(req.group) });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update group", error: err.message });
  }
};

export const listDepartments = async (req, res) => {
  try {
    const departments = await Department.find().sort({ name: 1 });
    res.json({ success: true, departments });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to list departments", error: err.message });
  }
};

export const listAdminGroups = async (req, res) => {
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 25, 1), 100);
    const filter = {};
    const allowedTypes = ["university", "department", "teacher_group", "course", "class", "semester"];
    if (allowedTypes.includes(req.query.type)) filter.type = req.query.type;
    if (/^\d+$/.test(String(req.query.semester ?? ""))) filter.semester = Number(req.query.semester);
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { name: { $regex: escaped, $options: "i" } },
        { courseCode: { $regex: escaped, $options: "i" } },
      ];
    }

    if (typeof req.query.department === "string" && req.query.department.trim()) {
      const departmentTerm = req.query.department.trim().slice(0, 100);
      const escaped = departmentTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const department = await Department.findOne({
        name: { $regex: `^${escaped}$`, $options: "i" },
      }).select("_id").lean();
      const courses = await Course.find({
        department: { $regex: `^${escaped}$`, $options: "i" },
      }).select("_id").lean();
      const departmentIds = courses.map((course) => course._id);
      if (department) departmentIds.push(department._id);
      filter.$and = [
        ...(filter.$or ? [{ $or: filter.$or }] : []),
        { $or: [{ departmentId: { $in: departmentIds } }, { courseId: { $in: courses.map((course) => course._id) } }] },
      ];
      delete filter.$or;
    }

    const [groups, total, departments, semesters] = await Promise.all([
      Group.find(filter)
        .populate("members.user", "name role department universityId studentId")
        .populate("courseId", "title courseCode department")
        .populate("departmentId", "name")
        .sort({ type: 1, name: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Group.countDocuments(filter),
      Department.find().select("name").sort({ name: 1 }).lean(),
      Group.distinct("semester", { semester: { $exists: true, $ne: null } }),
    ]);

    res.json({
      success: true,
      groups: groups.map((group) => ({
        ...group,
        members: (group.members || []).filter((member) => member.user),
        memberCount: (group.members || []).filter((member) => member.user).length,
      })),
      filters: {
        departments: departments.map((department) => department.name),
        semesters: semesters.filter(Number.isFinite).sort((a, b) => a - b),
      },
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load groups", error: err.message });
  }
};

export const synchronizeAdminGroups = async (_req, res) => {
  try {
    const users = await User.find({ role: { $in: ["student", "teacher", "admin"] } })
      .select("_id role")
      .lean();
    const failed = [];
    let synchronized = 0;
    for (const user of users) {
      try {
        await ensureUserGroups(user);
        synchronized += 1;
      } catch (error) {
        failed.push({ userId: user._id, message: error.message });
      }
    }
    res.status(failed.length ? 207 : 200).json({
      success: failed.length === 0,
      synchronized,
      failed,
      message: failed.length
        ? `Synchronized ${synchronized} users; ${failed.length} could not be synchronized.`
        : `Synchronized group memberships for ${synchronized} users.`,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Group synchronization failed", error: err.message });
  }
};