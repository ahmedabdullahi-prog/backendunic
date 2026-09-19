import UniversityStudent from "../model/UniversityStudent.js";
import Teacher from "../model/Teacher.js";
import PostBookmark from "../model/PostBookmark.js";

const AUTHOR_FIELDS =
  "name photo role department universityId studentId isUniversityVerified universityVerified semester gender";

export { AUTHOR_FIELDS };

export const serializePost = (post) => {
  if (!post) return post;
  const likes = post.likes ?? [];
  const comments = post.comments ?? [];
  return {
    ...post,
    likesCount:    likes.length,
    commentsCount: comments.length,
  };
};

export const serializePosts = (posts) => (Array.isArray(posts) ? posts.map(serializePost) : []);

/** Mark authors verified when linked in university DB (student or teacher). */
export const enrichAuthor = async (author) => {
  if (!author) return author;
  const plain = typeof author.toObject === "function" ? author.toObject() : { ...author };

  const verifiedOnUser = Boolean(plain.isUniversityVerified || plain.universityVerified);
  const uniId = (plain.universityId || plain.studentId || "").toUpperCase();

  if (verifiedOnUser && uniId) {
    return { ...plain, unisoVerified: true };
  }

  if (uniId) {
    const [student, teacher] = await Promise.all([
      UniversityStudent.findOne({ universityId: uniId }).select("universityId fullName department semester isClaimed status").lean(),
      Teacher.findOne({ universityId: uniId }).select("universityId fullName department isClaimed status role").lean(),
    ]);

    const record = student || teacher;
    if (record?.isClaimed) {
      return {
        ...plain,
        isUniversityVerified: true,
        universityVerified: true,
        unisoVerified:        true,
        department:           plain.department || record.department || null,
        semester:             plain.semester || record.semester || null,
        universityId:         plain.universityId || record.universityId,
      };
    }
  }

  if (plain.role === "teacher" && uniId) {
    return { ...plain, unisoVerified: true, isUniversityVerified: true };
  }

  return { ...plain, unisoVerified: verifiedOnUser };
};

export const enrichAuthorsInPosts = async (posts) => {
  const list = Array.isArray(posts) ? posts : [posts];
  const authorIds = new Set();

  for (const post of list) {
    if (post?.author?._id) authorIds.add(String(post.author._id));
    for (const c of post?.comments ?? []) {
      if (c?.author?._id) authorIds.add(String(c.author._id));
    }
  }

  const enrichedMap = new Map();
  await Promise.all(
    [...authorIds].map(async (id) => {
      const author = list.flatMap((p) => [
        p.author,
        ...(p.comments ?? []).map((c) => c.author),
      ]).find((a) => a && String(a._id) === id);
      if (author) enrichedMap.set(id, await enrichAuthor(author));
    })
  );

  return list.map((post) => {
    const author = enrichedMap.get(String(post.author?._id)) ?? post.author;
    const comments = (post.comments ?? []).map((c) => ({
      ...c,
      author: enrichedMap.get(String(c.author?._id)) ?? c.author,
    }));
    return serializePost({ ...post, author, comments });
  });
};

export const attachBookmarkedFlag = async (posts, userId) => {
  if (!userId || !posts?.length) return posts;
  const ids = posts.map((p) => p._id);
  const bookmarks = await PostBookmark.find({ user: userId, post: { $in: ids } }).select("post").lean();
  const bookmarkedSet = new Set(bookmarks.map((b) => String(b.post)));
  return posts.map((p) => ({ ...p, bookmarked: bookmarkedSet.has(String(p._id)) }));
};

/** Nest flat comments into top-level + replies for post detail view */
export const threadComments = (comments = []) => {
  const active = comments.filter((c) => c.status !== "deleted");
  const topLevel = active.filter((c) => !c.parentComment);
  const replies = active.filter((c) => c.parentComment);
  return topLevel.map((c) => ({
    ...c,
    replies: replies.filter((r) => String(r.parentComment) === String(c._id)),
  }));
};
