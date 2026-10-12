import Group from "../model/Group.js";
import Department from "../model/Department.js";
import { enrichAuthor } from "../services/communityHelpers.js";
import { ensureUserGroups } from "../services/groupProvisioning.js";
import { logAction } from "../middleware/groupPermissions.js";

const USER_POPULATE = "name photo role department universityId studentId semester office";

const formatGroup = async (group) => {
  if (!group?._id) return group;
  const populated = await Group.findById(group._id).populate("members.user", USER_POPULATE).lean();
  if (!populated) return group;
  const members = await Promise.all(
    (populated.members ?? []).map(async (m) => ({ ...m, user: m?.user ? await enrichAuthor(m.user) : null }))
  );
  return { ...populated, members, memberCount: members.length };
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

    const groups = await Group.find({ "members.user": req.user._id }).sort({ name: 1 }).lean();
    const formatted = await Promise.all(groups.map((g) => formatGroup(g)));

    // Filter out semester groups for teachers (teachers should never see semester sidebar)
    const isTeacher = req.user.role === "teacher";
    const filteredGroups = isTeacher ? formatted.filter((g) => g.type !== "semester") : formatted;

    res.json({
      success: true,
      groups: {
        university: filteredGroups.filter((g) => g.type === "university"),
        department: filteredGroups.filter((g) => g.type === "department"),
        semester: filteredGroups.filter((g) => g.type === "semester"),
        teacherGroups: filteredGroups.filter((g) => g.type === "teacher_group"),
        courses: filteredGroups.filter((g) => g.type === "course"),
        classes: filteredGroups.filter((g) => g.type === "class"),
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

    const groups = await Group.find({
      "members.user": req.user._id,
      name: { $regex: q.trim(), $options: "i" },
    })
      .limit(20)
      .lean();

    res.json({ success: true, groups: await Promise.all(groups.map((g) => formatGroup(g))) });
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