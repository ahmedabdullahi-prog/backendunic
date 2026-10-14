import mongoose from "mongoose";

const pageSchema = new mongoose.Schema({
  title: { type: String, default: "Page" },
  canvas_json: { type: String, default: "{}" },
  sort_order: { type: Number, default: 0 }
}, { timestamps: true });

pageSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id;
    delete ret._id;
  }
});

const designSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: false },
    examId: { type: mongoose.Schema.Types.ObjectId, ref: "Exam", default: null, index: true },
    questionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    name: { type: String, default: "Untitled Design" },
    canvas_json: { type: String, default: "{}" },
    width: { type: Number, default: 1080 },
    height: { type: Number, default: 1080 },
    thumbnail_url: { type: String, default: null },
    pages: [pageSchema]
  },
  { timestamps: true }
);

designSchema.set('toJSON', {
  virtuals: true,
  transform: (doc, ret) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
  }
});

export default mongoose.model("Design", designSchema);
