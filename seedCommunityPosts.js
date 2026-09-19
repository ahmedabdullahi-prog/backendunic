// seedCommunityPosts.js
// Run from Backend: node seedCommunityPosts.js
// Creates 3 demo community posts about MVC controllers (skips if posts already exist).

import mongoose from "mongoose";
import dotenv from "dotenv";
import Post from "./model/Post.js";
import User from "./model/User.js";

dotenv.config();

const MONGO_URI =
  process.env.DATABASEURL ||
  "mongodb://localhost:27017/E-LibraryTimeReservation";

const DEMO_POSTS = [
  {
    title: "What is a Controller in MVC?",
    content:
      "In the MVC pattern, the controller is the layer that receives HTTP requests, validates input, calls the right service or model, and returns a response.\n\n" +
      "Think of it as the traffic director: routes point to controller functions, and those functions decide what happens next — fetch data, create a record, or return an error.\n\n" +
      "Keeping controllers thin (business logic in services) makes your backend easier to test and maintain.",
    tags: ["mvc", "backend", "controllers"],
    semesterTag: "S3",
  },
  {
    title: "How PostController Powers Our Community API",
    content:
      "Our community module uses a dedicated PostController with clear responsibilities:\n\n" +
      "• getFeed — paginated posts for the home feed\n" +
      "• toggleLike — add or remove a like for the logged-in user\n" +
      "• addComment — append a comment and populate the author\n" +
      "• getTrending — aggregate popular tags\n\n" +
      "Each handler follows the same pattern: validate input → interact with the Post model → return a consistent JSON shape with { success, ... }.",
    tags: ["api", "nodejs", "express"],
    semesterTag: "S4",
  },
  {
    title: "Controller Best Practices for Student Projects",
    content:
      "When building your semester project, keep these controller rules in mind:\n\n" +
      "1. One responsibility per function (don't mix feed + search + delete in one handler).\n" +
      "2. Always check req.user for protected routes.\n" +
      "3. Return proper HTTP status codes (400 for bad input, 403 for forbidden, 404 for not found).\n" +
      "4. Use async/await with try/catch or a wrapper like catchAsync.\n\n" +
      "A clean controller layer is what separates a demo app from a production-ready system.",
    tags: ["best-practices", "software-engineering", "uniso"],
    semesterTag: "S5",
  },
];

const seed = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected:", MONGO_URI);

    const existing = await Post.countDocuments();
    if (existing >= DEMO_POSTS.length) {
      console.log(`Skipping — ${existing} post(s) already in database.`);
      await mongoose.disconnect();
      return;
    }

    let author = await User.findOne({ role: { $in: ["admin", "teacher", "student"] } }).sort({ createdAt: 1 });
    if (!author) {
      author = await User.findOne();
    }
    if (!author) {
      console.error("No users found. Create a user first, then re-run this seed.");
      process.exit(1);
    }

    console.log(`Seeding posts as author: ${author.name ?? author.email}`);

    for (const p of DEMO_POSTS) {
      const dup = await Post.findOne({ title: p.title });
      if (dup) {
        console.log(`  skip: "${p.title}"`);
        continue;
      }
      await Post.create({ ...p, author: author._id });
      console.log(`  created: "${p.title}"`);
    }

    const total = await Post.countDocuments();
    console.log(`Done. Total community posts: ${total}`);
    await mongoose.disconnect();
  } catch (err) {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
};

seed();
