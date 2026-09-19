import Roadmap from "../model/Roadmap.js";
import { AUTHOR_FIELDS, enrichAuthor } from "../services/communityHelpers.js";

const MAX_TOPICS = 100;
const MAX_RESOURCES_PER_TOPIC = 20;

const makeId = (prefix, i) => `${prefix}${Date.now().toString(36)}${i}`;

const sanitizeResources = (resources = []) =>
  resources
    .filter((r) => r?.url)
    .slice(0, MAX_RESOURCES_PER_TOPIC)
    .map((r, i) => ({
      resourceId: r.resourceId?.toString() || makeId("r", i),
      title: r.title?.trim() || r.url,
      type: ["article", "video", "docs", "book", "course", "link"].includes(r.type) ? r.type : "link",
      url: r.url.trim(),
    }));

const sanitizeTopics = (topics = []) =>
  topics.slice(0, MAX_TOPICS).map((t, i) => ({
    topicId: t.topicId?.toString() || makeId("t", i),
    title: t.title?.trim() || `Topic ${i + 1}`,
    description: t.description?.trim() || "",
    order: i,
    resources: sanitizeResources(t.resources),
  }));

const serializeRoadmap = (doc, viewerId) => {
  const r = typeof doc.toObject === "function" ? doc.toObject({ virtuals: true }) : { ...doc };
  const myProgress = viewerId
    ? (r.progress || []).find((p) => p.user?.toString() === viewerId.toString())
    : null;
  const completedTopicIds = myProgress?.completedTopicIds ?? [];
  const total = r.topics?.length ?? 0;
  const completedCount = (r.topics || []).filter((t) => completedTopicIds.includes(t.topicId)).length;

  return {
    ...r,
    progress: undefined, // never leak every user's progress to the client
    topicsCount: total,
    likesCount: r.likes?.length ?? 0,
    completedTopicIds,
    progressPercent: total ? Math.round((completedCount / total) * 100) : 0,
  };
};

const canEdit = (roadmap, user) =>
  roadmap.author.toString() === user._id.toString() || user.role === "admin";

export const listRoadmaps = async (req, res) => {
  try {
    const filter = {};
    if (req.query.semester) filter.semesterTag = req.query.semester;
    if (req.query.department) filter.department = req.query.department;
    if (req.query.mine === "true") filter.author = req.user._id;

    const roadmaps = await Roadmap.find(filter)
      .sort({ createdAt: -1 })
      .populate("author", AUTHOR_FIELDS)
      .lean({ virtuals: true });

    const enriched = await Promise.all(
      roadmaps.map(async (r) => ({
        ...serializeRoadmap(r, req.user._id),
        author: await enrichAuthor(r.author),
      }))
    );

    res.json({ success: true, roadmaps: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load roadmaps", error: err.message });
  }
};

export const getRoadmap = async (req, res) => {
  try {
    const roadmap = await Roadmap.findById(req.params.id)
      .populate("author", AUTHOR_FIELDS)
      .lean({ virtuals: true });

    if (!roadmap) return res.status(404).json({ success: false, message: "Roadmap not found" });

    res.json({
      success: true,
      roadmap: {
        ...serializeRoadmap(roadmap, req.user._id),
        author: await enrichAuthor(roadmap.author),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load roadmap", error: err.message });
  }
};

export const createRoadmap = async (req, res) => {
  try {
    const { title, description, semesterTag, faculty, department, tags, visibility, icon } = req.body;
    if (!title?.trim()) {
      return res.status(400).json({ success: false, message: "Title is required" });
    }

    const allowedRoles = ["teacher", "admin"];
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: "Only teachers and admins can create roadmaps" });
    }

    const topics = sanitizeTopics(req.body.topics);
    if (topics.length === 0) {
      return res.status(400).json({ success: false, message: "Add at least one topic" });
    }

    const roadmap = await Roadmap.create({
      title:       title.trim(),
      description: description?.trim() || "",
      icon:        icon?.trim() || "🗺️",
      author:      req.user._id,
      semesterTag: semesterTag?.trim() || req.user.semester?.toString() || null,
      faculty:     faculty?.trim() || null,
      department:  department?.trim() || req.user.department || null,
      tags:        Array.isArray(tags) ? tags.filter(Boolean).slice(0, 20) : [],
      topics,
      visibility: visibility === "department" ? "department" : "public",
    });

    const populated = await roadmap.populate("author", AUTHOR_FIELDS);
    res.status(201).json({
      success: true,
      roadmap: { ...serializeRoadmap(populated, req.user._id), author: await enrichAuthor(populated.author) },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to create roadmap", error: err.message });
  }
};

export const updateRoadmap = async (req, res) => {
  try {
    const roadmap = await Roadmap.findById(req.params.id);
    if (!roadmap) return res.status(404).json({ success: false, message: "Roadmap not found" });
    if (!canEdit(roadmap, req.user)) {
      return res.status(403).json({ success: false, message: "Not allowed to edit this roadmap" });
    }

    const { title, description, semesterTag, faculty, department, tags, visibility, icon, topics } = req.body;
    if (title !== undefined) roadmap.title = title.trim();
    if (description !== undefined) roadmap.description = description.trim();
    if (icon !== undefined) roadmap.icon = icon?.trim() || "🗺️";
    if (semesterTag !== undefined) roadmap.semesterTag = semesterTag?.trim() || null;
    if (faculty !== undefined) roadmap.faculty = faculty?.trim() || null;
    if (department !== undefined) roadmap.department = department?.trim() || null;
    if (tags !== undefined) roadmap.tags = Array.isArray(tags) ? tags.filter(Boolean).slice(0, 20) : roadmap.tags;
    if (visibility !== undefined) roadmap.visibility = visibility === "department" ? "department" : "public";

    if (topics !== undefined) {
      const cleanTopics = sanitizeTopics(topics);
      roadmap.topics = cleanTopics;

      const validIds = new Set(cleanTopics.map((t) => t.topicId));
      roadmap.progress = (roadmap.progress || []).map((p) => ({
        ...p,
        completedTopicIds: p.completedTopicIds.filter((id) => validIds.has(id)),
      }));
    }

    await roadmap.save();
    const populated = await roadmap.populate("author", AUTHOR_FIELDS);
    res.json({
      success: true,
      roadmap: { ...serializeRoadmap(populated, req.user._id), author: await enrichAuthor(populated.author) },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update roadmap", error: err.message });
  }
};

export const deleteRoadmap = async (req, res) => {
  try {
    const roadmap = await Roadmap.findById(req.params.id);
    if (!roadmap) return res.status(404).json({ success: false, message: "Roadmap not found" });
    if (!canEdit(roadmap, req.user)) {
      return res.status(403).json({ success: false, message: "Not allowed to delete this roadmap" });
    }
    await roadmap.deleteOne();
    res.json({ success: true, message: "Roadmap deleted" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to delete roadmap", error: err.message });
  }
};

export const toggleRoadmapLike = async (req, res) => {
  try {
    const roadmap = await Roadmap.findById(req.params.id);
    if (!roadmap) return res.status(404).json({ success: false, message: "Roadmap not found" });

    const uid = req.user._id.toString();
    const currentLikes = roadmap.likes || [];
    const liked = currentLikes.some((id) => id.toString() === uid);
    roadmap.likes = liked
      ? currentLikes.filter((id) => id.toString() !== uid)
      : [...currentLikes, req.user._id];
    await roadmap.save();

    res.json({ success: true, liked: !liked, likesCount: roadmap.likes.length });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update like", error: err.message });
  }
};

// Free toggle — mark a topic learned/not learned. No locking, no
// requirements. This is the only progress mutation in the whole feature.
export const toggleTopicComplete = async (req, res) => {
  try {
    const { topicId } = req.params;
    const roadmap = await Roadmap.findById(req.params.id);
    if (!roadmap) return res.status(404).json({ success: false, message: "Roadmap not found" });

    if (!roadmap.topics.some((t) => t.topicId === topicId)) {
      return res.status(404).json({ success: false, message: "Topic not found on this roadmap" });
    }

    const uid = req.user._id.toString();
    let entry = roadmap.progress.find((p) => p.user.toString() === uid);
    if (!entry) {
      roadmap.progress.push({ user: req.user._id, completedTopicIds: [], updatedAt: new Date() });
      entry = roadmap.progress[roadmap.progress.length - 1];
    }

    const isDone = entry.completedTopicIds.includes(topicId);
    entry.completedTopicIds = isDone
      ? entry.completedTopicIds.filter((id) => id !== topicId)
      : [...entry.completedTopicIds, topicId];
    entry.updatedAt = new Date();

    await roadmap.save();

    const total = roadmap.topics.length;
    const completedCount = entry.completedTopicIds.length;
    res.json({
      success: true,
      topicId,
      completed: !isDone,
      completedTopicIds: entry.completedTopicIds,
      progressPercent: total ? Math.round((completedCount / total) * 100) : 0,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update progress", error: err.message });
  }
};