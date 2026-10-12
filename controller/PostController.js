import mongoose from "mongoose";
import Post from "../model/Post.js";
import PostBookmark from "../model/PostBookmark.js";
import PostReport from "../model/PostReport.js";
import User from "../model/User.js";
import { socketEmitter } from "../socket/socketEmitter.js";
import {
  AUTHOR_FIELDS,
  enrichAuthor,
  enrichAuthorsInPosts,
  attachBookmarkedFlag,
  serializePost,
  threadComments,
} from "../services/communityHelpers.js";
import { notifyPostTagged } from "../services/notificationService.js";
import { translate } from "@vitalets/google-translate-api";

const mapPostsResponse = async (posts, userId) => {
  let result = await enrichAuthorsInPosts(posts);
  if (userId) result = await attachBookmarkedFlag(result, userId);
  return result;
};

// Tiny heuristic used only as a fallback if the translate call doesn't return
// a detected source language for some reason.
const SOMALI_HINTS = [" waa ", " waxaan ", " waxay ", " ku ", " iyo ", " maanta ", " ayaa "];
const guessLanguage = (text = "") => {
  const lower = ` ${text.toLowerCase()} `;
  return SOMALI_HINTS.some((w) => lower.includes(w)) ? "so" : "en";
};
 
export const translatePost = async (req, res) => {
  try {
    const { id } = req.params;
    const { targetLang } = req.body; // "en" | "so"
 
    if (!targetLang || !["en", "so"].includes(targetLang)) {
      return res.status(400).json({ success: false, message: "targetLang must be 'en' or 'so'." });
    }
 
    const post = await Post.findById(id).select("content");
    if (!post) {
      return res.status(404).json({ success: false, message: "Post not found." });
    }
    if (!post.content?.trim()) {
      return res.status(400).json({ success: false, message: "This post has no text to translate." });
    }
 
    const result = await translate(post.content, { to: targetLang });
 
    return res.json({
      success: true,
      translatedText: result.text,
      sourceLang: result.from?.language?.iso || guessLanguage(post.content),
      targetLang,
    });
  } catch (err) {
    console.error("translatePost error:", err);
    return res.status(500).json({ success: false, message: err + "Translation failed. Please try again." });
  }
};
 
// ── Feature 1: a given user's own posts, for the profile modal's Posts tab ──
export const getUserPostsByUser = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ success: false, message: "User not found", posts: [] });
    }
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
 
    const posts = await Post.find({ author: id })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("author", "name displayName photo role")
      .lean();
 
    return res.json({ success: true, posts, page });
  } catch (err) {
    console.error("getUserPostsByUser error:", err);
    return res.status(500).json({ success: false, message: "Could not load this user's posts." });
  }
};

// ── NEW: post/like/comment counts for the UserDetailsPage header ────────────
// This was the missing export causing:
//   "does not provide an export named 'getUserProfileStats'"
export const getUserProfileStats = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ success: false, message: "User not found", stats: { postsCount: 0, totalLikes: 0, totalComments: 0 } });
    }

    const posts = await Post.find({ author: id, status: { $ne: "deleted" } })
      .select("likes comments")
      .lean();

    const postsCount = posts.length;
    const totalLikes = posts.reduce((sum, p) => sum + (p.likes?.length ?? 0), 0);
    const totalComments = posts.reduce(
      (sum, p) => sum + (p.comments?.filter((c) => c.status !== "deleted").length ?? 0),
      0
    );

    return res.json({
      success: true,
      stats: { postsCount, totalLikes, totalComments },
    });
  } catch (err) {
    console.error("getUserProfileStats error:", err);
    return res.status(500).json({ success: false, message: "Failed to load profile stats", error: err.message });
  }
};

// Maps a multer file's mimetype to our attachment "type" enum.
// Returns null for anything not allowed (should already be filtered by
// the route's fileFilter, but this is a defensive second check).
const mimeToAttachmentType = (mimetype = "") => {
  if (mimetype.startsWith("image/")) return "image";
  if (mimetype.startsWith("video/")) return "video";
  if (mimetype === "application/pdf") return "pdf";
  return null;
};

export const getFeed = async (req, res) => {
  try {
    const page  = Math.max(parseInt(req.query.page,  10) || 1,  1);
    const limit = Math.min(parseInt(req.query.limit, 10) || 10, 50);
    const skip  = (page - 1) * limit;

    const filter = { status: { $ne: "deleted" } };
    if (req.query.tag) filter.tags = req.query.tag;
    if (req.query.semester) filter.semesterTag = req.query.semester;

    const [posts, total] = await Promise.all([
      Post.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("author", AUTHOR_FIELDS)
        .populate("comments.author", AUTHOR_FIELDS)
        .lean(),
      Post.countDocuments(filter),
    ]);

    const enriched = await mapPostsResponse(posts, req.user._id);

    res.status(200).json({
      success:    true,
      posts:      enriched,
      page,
      totalPages: Math.ceil(total / limit) || 1,
      totalPosts: total,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load community feed", error: err.message });
  }
};

export const searchPosts = async (req, res) => {
  try {
    const q = (req.query.q ?? "").trim();
    if (!q) return res.status(400).json({ success: false, message: "Search query is required" });

    const regex = new RegExp(q, "i");
    const posts = await Post.find({
      status: { $ne: "deleted" },
      $or: [{ content: regex }, { title: regex }, { tags: regex }],
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .populate("author", AUTHOR_FIELDS)
      .populate("comments.author", AUTHOR_FIELDS)
      .lean();

    res.status(200).json({ success: true, posts: await mapPostsResponse(posts, req.user._id) });
  } catch (err) {
    res.status(500).json({ success: false, message: "Search failed", error: err.message });
  }
};

/** Top tags for sidebar */
export const getTrending = async (req, res) => {
  try {
    const tags = await Post.aggregate([
      { $match: { status: { $ne: "deleted" }, tags: { $type: "array", $ne: [] } } },
      { $unwind: "$tags" },
      { $match: { tags: { $type: "string", $ne: "" } } },
      { $group:   { _id: "$tags", posts: { $sum: 1 } } },
      { $sort:    { posts: -1 } },
      { $limit:   20 },
      { $project: { _id: 0, tag: "$_id", posts: 1 } },
    ]);
    res.status(200).json({ success: true, tags });
  } catch (err) {
    console.error("getTrending error:", err);
    res.status(500).json({ success: false, message: "Failed to fetch trending topics", error: err.message });
  }
};

/** Top posts by engagement score for trending page */
export const getTrendingPosts = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);
    const posts = await Post.find({ status: { $ne: "deleted" } })
      .populate("author", AUTHOR_FIELDS)
      .populate("comments.author", AUTHOR_FIELDS)
      .lean();

    const now = Date.now();
    const scored = posts.filter((post) => post.author).map((post) => {
      const likes    = post.likes?.length ?? 0;
      const comments = post.comments?.length ?? 0;
      const createdAt = new Date(post.createdAt).getTime();
      const ageHours = Number.isFinite(createdAt) ? (now - createdAt) / 3600000 : 9999;
      const recentBoost = ageHours < 48 ? Math.max(0, 48 - ageHours) / 4 : 0;
      const score = likes * 2 + comments + recentBoost;
      return { ...serializePost(post), score };
    });

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);
    const enriched = await mapPostsResponse(top, req.user._id);

    res.status(200).json({ success: true, posts: enriched });
  } catch (err) {
    console.error("getTrendingPosts error:", err);
    res.status(500).json({ success: false, message: "Failed to load trending posts", error: err.message });
  }
};

export const getPost = async (req, res) => {
  try {
    const post = await Post.findOne({ _id: req.params.id, status: { $ne: "deleted" } })
      .populate("author", AUTHOR_FIELDS)
      .populate("comments.author", AUTHOR_FIELDS)
      .lean();

    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const [enriched] = await mapPostsResponse([post], req.user._id);
    enriched.comments = threadComments(enriched.comments);
    res.status(200).json({ success: true, post: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load post", error: err.message });
  }
};

export const createPost = async (req, res) => {
  try {
    const { content, title, semesterTag } = req.body;
    if (!content?.trim()) {
      return res.status(400).json({ success: false, message: "Post content cannot be empty" });
    }

    let tags = [];
    if (req.body.tags) {
      try   { tags = JSON.parse(req.body.tags); }
      catch { tags = []; }
    }
    if (!Array.isArray(tags)) tags = [];

    // req.files comes from upload.array("files", 10) — can be images,
    // videos, and pdfs mixed together in any order/quantity.
    // With multer-storage-cloudinary, file.path is already the full
    // Cloudinary secure URL, and file.filename is the Cloudinary public_id.
    const attachments = (req.files ?? [])
      .map((file) => {
        const type = mimeToAttachmentType(file.mimetype);
        if (!type) return null;
        return {
          type,
          url:      file.path,
          publicId: file.filename,
          name:     file.originalname,
          size:     file.size,
        };
      })
      .filter(Boolean);

    const post = await Post.create({
      author:      req.user._id,
      title:       title?.trim() || null,
      content:     content.trim(),
      attachments,
      tags,
      semesterTag: semesterTag?.trim() || null,
    });

    const populated = await post.populate("author", AUTHOR_FIELDS);
    const [serialized] = await mapPostsResponse([populated.toObject()], req.user._id);

    socketEmitter.emitPostCreated(serialized);

    // Fire-and-forget: notify students whose semester/tag matches this post.
    // Failure here must never block or fail the post-creation response.
    notifyPostTagged(populated, req.user, tags).catch((err) => {
      console.error("notifyPostTagged failed:", err.message);
    });

    res.status(201).json({ success: true, post: serialized });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to create post", error: err.message });
  }
};

export const deletePost = async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const isAuthor = post.author.toString() === req.user._id.toString();
    const isAdmin  = req.user.role === "admin";
    if (!isAuthor && !isAdmin) {
      return res.status(403).json({ success: false, message: "You are not allowed to delete this post" });
    }

    await PostBookmark.deleteMany({ post: post._id });
    post.status = "deleted";
    post.deletedAt = new Date();
    post.deletedBy = req.user._id;
    await post.save();

    socketEmitter.emitPostDeleted({ postId: req.params.id });

    res.status(200).json({ success: true, message: "Post deleted" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to delete post", error: err.message });
  }
};

export const toggleLike = async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const uid          = req.user._id.toString();
    const alreadyLiked = post.likes.some((id) => id.toString() === uid);

    if (alreadyLiked) {
      post.likes = post.likes.filter((id) => id.toString() !== uid);
    } else {
      post.likes.push(req.user._id);
    }

    await post.save();

    const payload = {
      postId:     post._id.toString(),
      liked:      !alreadyLiked,
      likesCount: post.likes.length,
      userId:     uid,
    };

    socketEmitter.emitPostLiked(payload);

    res.status(200).json({ success: true, ...payload });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update like", error: err.message });
  }
};

export const addComment = async (req, res) => {
  try {
    const { text } = req.body;
    if (!text?.trim()) {
      return res.status(400).json({ success: false, message: "Comment text cannot be empty" });
    }

    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    post.comments.push({ author: req.user._id, text: text.trim() });
    await post.save();
    await post.populate("comments.author", AUTHOR_FIELDS);

    const newComment = post.comments[post.comments.length - 1];
    const enrichedAuthor = await enrichAuthor(newComment.author);
    const commentPayload = {
      ...newComment.toObject(),
      author: enrichedAuthor,
    };

    socketEmitter.emitCommentNew({
      postId:        post._id.toString(),
      comment:       commentPayload,
      commentsCount: post.comments.length,
      userId:        req.user._id.toString(),
    });

    res.status(201).json({
      success:       true,
      comment:       commentPayload,
      comments:      post.comments,
      commentsCount: post.comments.length,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to add comment", error: err.message });
  }
};

export const deleteComment = async (req, res) => {
  try {
    const { id: postId, commentId } = req.params;
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const comment = post.comments.id(commentId);
    if (!comment) return res.status(404).json({ success: false, message: "Comment not found" });

    const isAuthor = comment.author.toString() === req.user._id.toString();
    const isAdmin  = req.user.role === "admin";
    if (!isAuthor && !isAdmin) {
      return res.status(403).json({ success: false, message: "You are not allowed to delete this comment" });
    }

    comment.deleteOne();
    await post.save();

    socketEmitter.emitCommentDeleted({
      postId,
      commentId,
      commentsCount: post.comments.length,
    });

    res.status(200).json({ success: true, message: "Comment deleted", commentsCount: post.comments.length });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to delete comment", error: err.message });
  }
};

export const getBookmarks = async (req, res) => {
  try {
    const bookmarks = await PostBookmark.find({ user: req.user._id })
      .sort({ createdAt: -1 })
      .populate({
        path:   "post",
        populate: [
          { path: "author", select: AUTHOR_FIELDS },
          { path: "comments.author", select: AUTHOR_FIELDS },
        ],
      })
      .lean();

    const posts = bookmarks
      .map((b) => b.post)
      .filter(Boolean);

    const enriched = (await mapPostsResponse(posts, req.user._id)).map((p) => ({
      ...p,
      bookmarked: true,
    }));

    res.status(200).json({ success: true, posts: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load bookmarks", error: err.message });
  }
};

export const toggleBookmark = async (req, res) => {
  try {
    const postId = req.params.postId ?? req.params.id;
    const post = await Post.findById(postId);
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const existing = await PostBookmark.findOne({ user: req.user._id, post: postId });

    if (existing) {
      await existing.deleteOne();
      res.status(200).json({ success: true, bookmarked: false, postId });
      return;
    }

    await PostBookmark.create({ user: req.user._id, post: postId });
    res.status(200).json({ success: true, bookmarked: true, postId });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update bookmark", error: err.message });
  }
};

export const getCommunityUser = async (req, res) => {
  try {
    if (!req.params.id || !mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    const user = await User.findById(req.params.id).select(AUTHOR_FIELDS + " email bio").lean();
    if (!user || user.deletedAt) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const enriched = await enrichAuthor(user);
    res.status(200).json({ success: true, user: enriched });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load profile", error: err.message });
  }
};

export const updatePost = async (req, res) => {
  try {
    const post = await Post.findOne({ _id: req.params.id, status: { $ne: "deleted" } });
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const isAuthor = post.author.toString() === req.user._id.toString();
    const isAdmin  = req.user.role === "admin";
    if (!isAuthor && !isAdmin) {
      return res.status(403).json({ success: false, message: "You are not allowed to edit this post" });
    }

    const { content, title } = req.body;
    if (content !== undefined) {
      if (!content?.trim()) return res.status(400).json({ success: false, message: "Post content cannot be empty" });
      if (content.length > 5000) return res.status(400).json({ success: false, message: "Content exceeds 5000 characters" });
      post.content = content.trim();
    }
    if (title !== undefined) post.title = title?.trim() || null;
    post.editedAt = new Date();
    await post.save();

    const populated = await post.populate("author", AUTHOR_FIELDS);
    const [serialized] = await mapPostsResponse([populated.toObject()], req.user._id);
    res.status(200).json({ success: true, post: serialized });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update post", error: err.message });
  }
};

export const reportPost = async (req, res) => {
  try {
    const { reason } = req.body;
    if (!reason?.trim()) return res.status(400).json({ success: false, message: "Report reason is required" });

    const post = await Post.findOne({ _id: req.params.id, status: { $ne: "deleted" } });
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const categories = ["spam", "harassment", "fake", "violence"];
    const lower = reason.toLowerCase();
    const category = categories.find((c) => lower.includes(c)) ?? "other";

    await PostReport.findOneAndUpdate(
      { post: post._id, reportedBy: req.user._id },
      { reason: reason.trim(), category, status: "pending" },
      { upsert: true, returnDocument: "after" }
    );

    if (post.status === "active") {
      post.status = "reported";
      await post.save();
    }

    res.status(201).json({ success: true, message: "Report submitted" });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to submit report", error: err.message });
  }
};

export const replyToComment = async (req, res) => {
  try {
    const { text } = req.body;
    if (!text?.trim()) return res.status(400).json({ success: false, message: "Reply text cannot be empty" });

    const post = await Post.findOne({ _id: req.params.id, status: { $ne: "deleted" } });
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const parent = post.comments.id(req.params.commentId);
    if (!parent) return res.status(404).json({ success: false, message: "Comment not found" });

    post.comments.push({
      author: req.user._id,
      text: text.trim(),
      parentComment: parent._id,
    });
    await post.save();
    await post.populate("comments.author", AUTHOR_FIELDS);

    const newComment = post.comments[post.comments.length - 1];
    const enrichedAuthor = await enrichAuthor(newComment.author);
    const commentPayload = { ...newComment.toObject(), author: enrichedAuthor };

    socketEmitter.emitCommentNew({
      postId:        post._id.toString(),
      comment:       commentPayload,
      commentsCount: post.comments.filter((c) => c.status !== "deleted").length,
      userId:        req.user._id.toString(),
    });

    res.status(201).json({
      success:       true,
      comment:       commentPayload,
      commentsCount: post.comments.filter((c) => c.status !== "deleted").length,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to add reply", error: err.message });
  }
};

export const updateComment = async (req, res) => {
  try {
    const { text } = req.body;
    if (!text?.trim()) return res.status(400).json({ success: false, message: "Comment text cannot be empty" });

    const post = await Post.findOne({ _id: req.params.id, status: { $ne: "deleted" } });
    if (!post) return res.status(404).json({ success: false, message: "Post not found" });

    const comment = post.comments.id(req.params.commentId);
    if (!comment) return res.status(404).json({ success: false, message: "Comment not found" });

    const isAuthor = comment.author.toString() === req.user._id.toString();
    const isAdmin  = req.user.role === "admin";
    if (!isAuthor && !isAdmin) {
      return res.status(403).json({ success: false, message: "You are not allowed to edit this comment" });
    }

    comment.text = text.trim();
    comment.editedAt = new Date();
    await post.save();
    await post.populate("comments.author", AUTHOR_FIELDS);

    const enrichedAuthor = await enrichAuthor(comment.author);
    res.status(200).json({
      success: true,
      comment: { ...comment.toObject(), author: enrichedAuthor },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update comment", error: err.message });
  }
};
