import mongoose from "mongoose";

/**
 * roadmap.sh-style data model — kept deliberately simple.
 *
 * A Roadmap is a SEQUENTIAL list of Topics. Each topic is just something
 * to learn: a title, a short description, and a list of resources to
 * learn it from (docs, videos, articles, etc). There are no assignments,
 * no quizzes, and no locking — the roadmap's only job is to tell someone
 * what to learn and where to learn it. Students can simply check topics
 * off as they learn them.
 */

const ResourceSchema = new mongoose.Schema(
  {
    resourceId: { type: String, required: true },
    title:      { type: String, required: true, trim: true, maxlength: 200 },
    type: {
      type: String,
      enum: ["article", "video", "docs", "book", "course", "link"],
      default: "link",
    },
    url: { type: String, trim: true, maxlength: 1000 },
  },
  { _id: false }
);

const TopicSchema = new mongoose.Schema(
  {
    topicId:     { type: String, required: true },
    title:       { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 2000, default: "" },
    order:       { type: Number, required: true }, // 0-based sequential position
    resources:   { type: [ResourceSchema], default: [] },
  },
  { _id: false }
);

// Per-user "what have I learned" tracking — free-form, nothing gated.
const StudentProgressSchema = new mongoose.Schema(
  {
    user:               { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    completedTopicIds:  { type: [String], default: [] },
    updatedAt:          { type: Date, default: Date.now },
  },
  { _id: false }
);

const RoadmapSchema = new mongoose.Schema(
  {
    title:       { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, trim: true, maxlength: 3000, default: "" },
    author:      { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },

    semesterTag: { type: String, trim: true, default: null },
    faculty:     { type: String, trim: true, default: null },
    department:  { type: String, trim: true, default: null },
    icon:        { type: String, trim: true, default: "🗺️" },
    tags:        { type: [String], default: [] },

    topics: { type: [TopicSchema], default: [] },

    visibility: { type: String, enum: ["public", "department"], default: "public" },
    likes:      [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    progress:   { type: [StudentProgressSchema], default: [] },
  },
  { timestamps: true }
);

RoadmapSchema.index({ createdAt: -1 });
RoadmapSchema.index({ semesterTag: 1, department: 1 });
RoadmapSchema.index({ "progress.user": 1 });

RoadmapSchema.virtual("topicsCount").get(function () {
  return this.topics?.length ?? 0;
});

RoadmapSchema.virtual("likesCount").get(function () {
  return this.likes?.length ?? 0;
});

// Keep topics sequential and topicIds unique.
RoadmapSchema.pre("validate", function () {
  if (!this.topics?.length) return ;

  const ids = new Set();
  for (const t of this.topics) {
    if (ids.has(t.topicId)) {
      return (new Error(`Duplicate topicId: ${t.topicId}`));
    }
    ids.add(t.topicId);
  }

  this.topics.sort((a, b) => a.order - b.order);
  this.topics.forEach((t, i) => {
    t.order = i;
  });

});

RoadmapSchema.set("toJSON", { virtuals: true });
RoadmapSchema.set("toObject", { virtuals: true });

export default mongoose.model("Roadmap", RoadmapSchema);