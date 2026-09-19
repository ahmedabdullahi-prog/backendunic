// controller/ELibraryController.js
// Handles: favorites, recommendations, reading progress, bookmarks, highlights
//
// ── SMART RECOMMENDATIONS ─────────────────────────────────────────────────────
// getRecommendations() now builds personalized results in three layers:
//
//  1. new_arrival   — books added in the last 60 days the user hasn't touched
//  2. same_author   — other books by authors the user has read
//  3. related_topic — books in clusters related to what the user has read,
//                     powered by a keyword → topic-cluster → related-cluster
//                     graph (computer science → networking → AI, etc.;
//                     sharia/fiqh → islamic-studies → general-religion, etc.)
//  4. popular       — top-borrowed fill-up if fewer than MAX_RECS total
//
// Every returned book carries `_reason` and `_reasonLabel` so the frontend
// can explain why it was recommended.
//
// ── booksRead STAT ────────────────────────────────────────────────────────────
// getMyLibrary() now returns `stats.booksRead` (percent >= 90 in progressStore)
// alongside the existing favorites / continueReading / recentlyRead / bookmarks.
//
// ── IN-MEMORY STORES WARNING ─────────────────────────────────────────────────
// favStore / progressStore / bookmarkStore / highlightStore are plain in-memory
// Maps. They are wiped on every server restart. Replace with real Mongoose
// models for production persistence.

import Book from "../model/Book.js";
import UniversityStudent from "../model/UniversityStudent.js";
import { AppError } from "../utils/AppError.js";

// ─── In-memory stores ─────────────────────────────────────────────────────────
const favStore = new Map(); // Map<userId, Set<bookId>>
const progressStore = new Map(); // Map<`userId:bookId`, progressObject>
const bookmarkStore = new Map(); // Map<`userId:bookId`, bookmark[]>
const highlightStore = new Map(); // Map<`userId:bookId`, highlight[]>

const userKey = (req) => req.user?._id?.toString() ?? "anon";
const bookKey = (uid, id) => `${uid}:${id}`;

// ─── Topic-cluster system ─────────────────────────────────────────────────────
// Each cluster has trigger keywords (matched against lowercased title+category).
// RELATED_CLUSTERS maps cluster → directly related clusters so we can surface
// cross-discipline recommendations (CS user → also networking, AI, math).

const TOPIC_CLUSTERS = {
  "computer-science": ["computer", "computing", "programming", "software", "algorithm",
    "database", "coding", "developer", "object-oriented", "compiler",
    "operating system", "data structure"],
  "networking": ["network", "networking", "internet", "protocol", "tcp", "cisco",
    "routing", "wireless", "cybersecurity", "cyber", "firewall",
    "packet", "bandwidth", "lan", "wan"],
  "artificial-intelligence": ["artificial intelligence", "machine learning", "deep learning",
    "neural", "nlp", "natural language", "computer vision",
    "reinforcement", "generative", "llm", "gpt", "data science"],
  "mathematics": ["mathematics", "calculus", "algebra", "statistics", "geometry",
    "probability", "discrete", "linear", "differential"],
  "engineering": ["engineering", "mechanical", "electrical", "civil", "structural",
    "chemical", "electronics", "circuit", "thermodynamics"],
  "physics-science": ["physics", "chemistry", "quantum", "optics", "relativity",
    "astrophysics", "cosmology", "nuclear"],
  "islamic-studies": ["islam", "islamic", "quran", "hadith", "fiqh", "sharia",
    "sunnah", "aqeedah", "tafsir", "usul", "halal", "haram",
    "zakat", "hajj", "salah", "fatwa", "ijtihad", "uloom"],
  "general-religion": ["religion", "religious", "theology", "faith", "spiritual",
    "worship", "divine", "god", "prayer", "belief", "church",
    "scripture", "monotheism"],
  "law": ["law", "legal", "legislation", "constitution", "justice",
    "court", "criminal", "civil", "rights", "statute", "attorney",
    "jurisprudence", "verdict", "litigation", "contract"],
  "business-economics": ["business", "economics", "management", "finance", "marketing",
    "trade", "accounting", "investment", "entrepreneurship",
    "startup", "supply chain", "logistics", "microeconomics",
    "macroeconomics"],
  "medicine-health": ["medicine", "medical", "health", "clinical", "disease",
    "treatment", "pharmacy", "anatomy", "physiology", "therapy",
    "surgery", "nursing", "public health", "epidemiology"],
  "history": ["history", "historical", "ancient", "civilization", "empire",
    "revolution", "century", "colonial", "heritage", "dynasty",
    "archaeology"],
  "literature-language": ["literature", "novel", "poetry", "fiction", "narrative",
    "linguistics", "writing", "rhetoric", "grammar", "prose"],
  "sociology-psychology": ["sociology", "psychology", "social", "behavior", "culture",
    "anthropology", "education", "pedagogy", "cognitive",
    "mental health", "counseling"],
};

// Bidirectional relationship graph between clusters
const RELATED_CLUSTERS = {
  "computer-science": ["networking", "artificial-intelligence", "mathematics", "engineering"],
  "networking": ["computer-science", "artificial-intelligence", "engineering"],
  "artificial-intelligence": ["computer-science", "mathematics", "business-economics"],
  "mathematics": ["physics-science", "computer-science", "engineering"],
  "engineering": ["mathematics", "physics-science", "computer-science"],
  "physics-science": ["mathematics", "engineering", "medicine-health"],
  "islamic-studies": ["general-religion", "law", "history", "literature-language"],
  "general-religion": ["islamic-studies", "sociology-psychology", "history", "literature-language"],
  "law": ["islamic-studies", "business-economics", "sociology-psychology"],
  "business-economics": ["law", "mathematics", "sociology-psychology"],
  "medicine-health": ["physics-science", "sociology-psychology", "biology"],
  "history": ["sociology-psychology", "literature-language", "islamic-studies"],
  "literature-language": ["history", "sociology-psychology", "islamic-studies"],
  "sociology-psychology": ["history", "literature-language", "law", "business-economics"],
};

/**
 * Returns all topic cluster names that match the book's title + category.
 */
const getClusters = (title = "", category = "") => {
  const text = `${title} ${category}`.toLowerCase();
  const matched = [];
  for (const [cluster, keywords] of Object.entries(TOPIC_CLUSTERS)) {
    if (keywords.some((kw) => text.includes(kw))) matched.push(cluster);
  }
  return matched;
};

/**
 * Expands a set of primary clusters to include directly related clusters.
 */
const expandClusters = (clusters = []) => {
  const all = new Set(clusters);
  for (const c of clusters) {
    (RELATED_CLUSTERS[c] ?? []).forEach((r) => all.add(r));
  }
  return [...all];
};

/**
 * Extract all meaningful keywords from a book title (≥4 chars, non-stop-word).
 */
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "onto",
  "about", "book", "guide", "handbook", "introduction", "edition", "volume",
  "part", "series", "study", "basic", "advanced", "complete", "practical",
]);

const titleKeywords = (title = "") =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));

// Escape user-provided strings for safe regex usage
const escapeRegex = (s = "") => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ─── FAVORITES ────────────────────────────────────────────────────────────────

// GET /api/e-library/favorites
export const getFavorites = async (req, res, next) => {
  try {
    const uid = userKey(req);
    const ids = [...(favStore.get(uid) ?? new Set())];
    const books = ids.length
      ? await Book.find({ _id: { $in: ids }, status: "active" })
        .select("title author coverImage category format rating borrowCount")
        .lean()
      : [];
    res.json({ success: true, data: books });
  } catch (err) {
    next(err);
  }
};

// POST /api/e-library/favorites/:bookId  — toggles on/off
export const toggleFavorite = async (req, res, next) => {
  try {
    const uid = userKey(req);
    const bookId = req.params.bookId;
    if (!favStore.has(uid)) favStore.set(uid, new Set());
    const set = favStore.get(uid);
    const added = !set.has(bookId);
    added ? set.add(bookId) : set.delete(bookId);
    res.json({ success: true, favorited: added });
  } catch (err) {
    next(err);
  }
};

// ─── RECOMMENDATIONS ──────────────────────────────────────────────────────────

const MAX_RECS = 12; // total books returned
const NEW_ARRIVAL_DAYS = 60; // books added within this window = "new"

// GET /api/e-library/recommendations
export const getRecommendations = async (req, res, next) => {
  try {
    const uid = userKey(req);

    // ── Gather user signals ───────────────────────────────────────────────────
    const favIds = [...(favStore.get(uid) ?? new Set())];

    const progressEntries = [];
    for (const [k, prog] of progressStore.entries()) {
      if (!k.startsWith(uid + ":")) continue;
      progressEntries.push({ bookId: k.split(":")[1], prog });
    }

    // Books the user has started or saved
    const interactedIds = [
      ...new Set([...favIds, ...progressEntries.map((e) => e.bookId)]),
    ];

    // Fetch interacted books to learn authors + clusters
    let userAuthors = new Set();
    let userClusters = new Set();
    // Try to determine user's department (from registry or user profile)
    let userDept = null;
    try {
      const regModel = req.user?.registryModel;
      const regId = req.user?.registryId;
      if (regModel === "UniversityStudent" && regId) {
        const student = await UniversityStudent.findById(regId).select("department").lean();
        userDept = student?.department?.trim() || null;
      } else if (req.user?.department) {
        userDept = req.user.department?.trim() || null;
      }
    } catch (e) {
      // ignore department resolution errors — recommendations still work
    }

    if (interactedIds.length) {
      const interacted = await Book.find({ _id: { $in: interactedIds } })
        .select("title author category")
        .lean();

      interacted.forEach((b) => {
        if (b.author) userAuthors.add(b.author.trim());
        getClusters(b.title, b.category).forEach((c) => userClusters.add(c));
      });
    }

    const relatedClusters = expandClusters([...userClusters]);
    const collected = []; // { book, reason, reasonLabel }
    const usedIds = new Set(interactedIds);

    const addBook = (book, reason, reasonLabel) => {
      const id = String(book._id);
      if (usedIds.has(id)) return;
      usedIds.add(id);
      collected.push({ ...book, _reason: reason, _reasonLabel: reasonLabel });
    };

    // ── Layer 1: New arrivals ─────────────────────────────────────────────────
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - NEW_ARRIVAL_DAYS);

    const newBooks = await Book.find({
      status: "active",
      createdAt: { $gte: cutoff },
      _id: { $nin: interactedIds },
    })
      .sort({ createdAt: -1 })
      .limit(4)
      .select("title author coverImage category format rating borrowCount createdAt")
      .lean();

    newBooks.forEach((b) => addBook(b, "new_arrival", "New Arrival"));

    // ── Layer 2: Same-author recommendations ──────────────────────────────────
    if (userAuthors.size > 0) {
      const authorBooks = await Book.find({
        status: "active",
        format: { $in: ["ebook", "both"] },
        author: { $in: [...userAuthors] },
        _id: { $nin: [...usedIds] },
      })
        .sort({ borrowCount: -1, rating: -1 })
        .limit(4)
        .select("title author coverImage category format rating borrowCount")
        .lean();

      authorBooks.forEach((b) =>
        addBook(b, "same_author", `By ${b.author}`)
      );
    }

    // ── Layer 3: Related-topic recommendations ────────────────────────────────
    if (relatedClusters.length > 0) {
      // Build a $or query: books whose title/category matches any related cluster keyword
      const keywordsToMatch = [
        ...new Set(
          relatedClusters.flatMap((c) => TOPIC_CLUSTERS[c] ?? [])
        ),
      ];

      // Use MongoDB regex OR across title+category
      const regexOr = keywordsToMatch.map((kw) => ({
        $or: [
          { title: { $regex: kw, $options: "i" } },
          { category: { $regex: kw, $options: "i" } },
        ],
      }));

      const topicBooks = await Book.find({
        status: "active",
        format: { $in: ["ebook", "both"] },
        _id: { $nin: [...usedIds] },
        $or: regexOr,
      })
        .sort({ borrowCount: -1, rating: -1 })
        .limit(6)
        .select("title author coverImage category format rating borrowCount")
        .lean();

      topicBooks.forEach((b) => {
        // Find which cluster matched this book for the label
        const bookClusters = getClusters(b.title, b.category);
        const matchedRelated = bookClusters.find((c) => relatedClusters.includes(c));
        const label = matchedRelated
          ? matchedRelated.replace(/-/g, " ").replace(/\b\w/g, (l) => l.toUpperCase())
          : "Related Topic";
        addBook(b, "related_topic", label);
      });
    }

    // ── Layer 3b: Department-based recommendations (prioritize books in user's department)
    if (userDept && collected.length < MAX_RECS) {
      const deptRegex = escapeRegex(userDept);
      const deptBooks = await Book.find({
        status: "active",
        format: { $in: ["ebook", "both"] },
        _id: { $nin: [...usedIds] },
        $or: [
          { category: { $regex: deptRegex, $options: "i" } },
          { title: { $regex: deptRegex, $options: "i" } }
        ],
      })
        .sort({ borrowCount: -1, rating: -1 })
        .limit(6)
        .select("title author coverImage category format rating borrowCount")
        .lean();

      deptBooks.forEach((b) => addBook(b, "department", `From your department (${userDept})`));
    }

    // ── Layer 4: Popular fill-up ──────────────────────────────────────────────
    if (collected.length < MAX_RECS) {
      const filler = await Book.find({
        status: "active",
        format: { $in: ["ebook", "both"] },
        _id: { $nin: [...usedIds] },
      })
        .sort({ borrowCount: -1, rating: -1 })
        .limit(MAX_RECS - collected.length)
        .select("title author coverImage category format rating borrowCount")
        .lean();

      filler.forEach((b) => addBook(b, "popular", "Popular"));
    }

    // ── booksRead stat (percent >= 90) ────────────────────────────────────────
    let booksRead = 0;
    for (const [k, prog] of progressStore.entries()) {
      if (k.startsWith(uid + ":") && (prog.percent ?? 0) >= 90) booksRead++;
    }

    res.json({
      success: true,
      booksRead,
      data: collected.slice(0, MAX_RECS),
    });
  } catch (err) {
    next(err);
  }
};

// ─── READING PROGRESS ─────────────────────────────────────────────────────────

// GET /api/e-library/progress/:bookId
export const getProgress = async (req, res, next) => {
  try {
    const key = bookKey(userKey(req), req.params.bookId);
    const data = progressStore.get(key) ?? null;
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// PUT /api/e-library/progress/:bookId
export const saveProgress = async (req, res, next) => {
  try {
    const key = bookKey(userKey(req), req.params.bookId);
    const prev = progressStore.get(key) ?? {};
    const next_ = {
      ...prev,
      bookId: req.params.bookId,
      lastPage: req.body.lastPage ?? prev.lastPage,
      percent: req.body.percent ?? prev.percent,
      timeSpent: (prev.timeSpent ?? 0) + (req.body.timeSpent ?? 0),
      updatedAt: new Date(),
    };
    progressStore.set(key, next_);
    res.json({ success: true, data: next_ });
  } catch (err) {
    next(err);
  }
};

// ─── BOOKMARKS ────────────────────────────────────────────────────────────────

let bmSeq = 1;

// GET /api/e-library/bookmarks/:bookId
export const getBookmarks = async (req, res, next) => {
  try {
    const key = bookKey(userKey(req), req.params.bookId);
    const data = bookmarkStore.get(key) ?? [];
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// POST /api/e-library/bookmarks/:bookId
export const addBookmark = async (req, res, next) => {
  try {
    const key = bookKey(userKey(req), req.params.bookId);
    const list = bookmarkStore.get(key) ?? [];
    const bm = {
      _id: String(bmSeq++),
      bookId: req.params.bookId,
      page: req.body.page,
      note: req.body.note ?? "",
      label: req.body.label ?? "",
      createdAt: new Date(),
    };
    list.push(bm);
    bookmarkStore.set(key, list);
    res.status(201).json({ success: true, data: bm });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/e-library/bookmarks/:bookmarkId
export const removeBookmark = async (req, res, next) => {
  try {
    const uid = userKey(req);
    for (const [k, list] of bookmarkStore.entries()) {
      if (!k.startsWith(uid + ":")) continue;
      const idx = list.findIndex((b) => b._id === req.params.bookmarkId);
      if (idx !== -1) {
        list.splice(idx, 1);
        return res.json({ success: true });
      }
    }
    next(new AppError("Bookmark not found", 404));
  } catch (err) {
    next(err);
  }
};

// ─── HIGHLIGHTS ───────────────────────────────────────────────────────────────

let hlSeq = 1;

// GET /api/e-library/highlights/:bookId
export const getHighlights = async (req, res, next) => {
  try {
    const key = bookKey(userKey(req), req.params.bookId);
    const data = highlightStore.get(key) ?? [];
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// POST /api/e-library/highlights/:bookId
export const addHighlight = async (req, res, next) => {
  try {
    const key = bookKey(userKey(req), req.params.bookId);
    const list = highlightStore.get(key) ?? [];
    const hl = { _id: String(hlSeq++), ...req.body, createdAt: new Date() };
    list.push(hl);
    highlightStore.set(key, list);
    res.status(201).json({ success: true, data: hl });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/e-library/highlights/:highlightId
export const removeHighlight = async (req, res, next) => {
  try {
    const uid = userKey(req);
    for (const [k, list] of highlightStore.entries()) {
      if (!k.startsWith(uid + ":")) continue;
      const idx = list.findIndex((h) => h._id === req.params.highlightId);
      if (idx !== -1) {
        list.splice(idx, 1);
        return res.json({ success: true });
      }
    }
    next(new AppError("Highlight not found", 404));
  } catch (err) {
    next(err);
  }
};

// ─── MY LIBRARY ───────────────────────────────────────────────────────────────
//
// Returns:
//   favorites:       [ { _id, title, author, coverImage, ... } ]
//   continueReading: [ { _id, bookId: <book>, percent, lastPage } ]
//   recentlyRead:    [ { _id, bookId: <book>, updatedAt, percent } ]
//   bookmarks:       [ { _id, bookId: <book>, page, note } ]
//   stats:           { booksRead, inProgress, totalSaved, totalBookmarks }
//
// GET /api/e-library/my-library
export const getMyLibrary = async (req, res, next) => {
  try {
    const uid = userKey(req);

    // ── Favorites ────────────────────────────────────────────────────────────
    const favIds = [...(favStore.get(uid) ?? new Set())];
    const favorites = favIds.length
      ? await Book.find({ _id: { $in: favIds }, status: "active" })
        .select("title author coverImage category format rating")
        .lean()
      : [];

    // ── Progress entries ──────────────────────────────────────────────────────
    const progressEntries = [];
    for (const [k, prog] of progressStore.entries()) {
      if (!k.startsWith(uid + ":")) continue;
      progressEntries.push({ bookId: k.split(":")[1], prog });
    }

    const progressBookIds = progressEntries.map((e) => e.bookId);
    const progressBooksRaw = progressBookIds.length
      ? await Book.find({ _id: { $in: progressBookIds } })
        .select("title author coverImage category format")
        .lean()
      : [];
    const progressBookMap = new Map(progressBooksRaw.map((b) => [String(b._id), b]));

    // continueReading: started but not finished (percent < 100, lastPage > 1 or percent > 0)
    const continueReading = progressEntries
      .filter((e) => {
        const pct = e.prog.percent ?? 0;
        const page = e.prog.lastPage ?? 1;
        return (pct > 0 || page > 1) && pct < 100;
      })
      .map((e) => {
        const book = progressBookMap.get(e.bookId);
        if (!book) return null;
        return {
          _id: `progress:${e.bookId}`,
          bookId: book,
          percent: e.prog.percent ?? 0,
          lastPage: e.prog.lastPage ?? 1,
          updatedAt: e.prog.updatedAt,
        };
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));

    // recentlyRead: all progress records, most recent first, capped at 20
    const recentlyRead = progressEntries
      .map((e) => {
        const book = progressBookMap.get(e.bookId);
        if (!book) return null;
        return {
          _id: `recent:${e.bookId}`,
          bookId: book,
          percent: e.prog.percent ?? 0,
          lastPage: e.prog.lastPage ?? 1,
          updatedAt: e.prog.updatedAt,
        };
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
      .slice(0, 20);

    // ── Bookmarks ─────────────────────────────────────────────────────────────
    const bookmarkEntries = [];
    for (const [k, list] of bookmarkStore.entries()) {
      if (!k.startsWith(uid + ":")) continue;
      const bookId = k.split(":")[1];
      list.forEach((bm) => bookmarkEntries.push({ bookId, bm }));
    }

    const bookmarkBookIds = [...new Set(bookmarkEntries.map((e) => e.bookId))];
    const bookmarkBooksRaw = bookmarkBookIds.length
      ? await Book.find({ _id: { $in: bookmarkBookIds } })
        .select("title author coverImage category format")
        .lean()
      : [];
    const bookmarkBookMap = new Map(bookmarkBooksRaw.map((b) => [String(b._id), b]));

    const bookmarks = bookmarkEntries
      .map((e) => {
        const book = bookmarkBookMap.get(e.bookId);
        if (!book) return null;
        return {
          _id: `bookmark:${e.bookId}:${e.bm._id}`,
          bookId: book,
          page: e.bm.page,
          note: e.bm.note ?? "",
          label: e.bm.label ?? "",
          createdAt: e.bm.createdAt,
        };
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // ── Stats ──────────────────────────────────────────────────────────────────
    // booksRead = any progress entry where percent >= 90
    const booksRead = progressEntries.filter((e) => (e.prog.percent ?? 0) >= 90).length;

    res.json({
      success: true,
      data: {
        favorites,
        continueReading,
        recentlyRead,
        bookmarks,
        stats: {
          booksRead,
          inProgress: continueReading.length,
          totalSaved: favorites.length,
          totalBookmarks: bookmarks.length,
        },
      },
    });
  } catch (err) {
    next(err);
  }
};