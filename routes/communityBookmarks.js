import express from "express";
import { protect } from "../middleware/AuthMiddleware.js";
import { getBookmarks, toggleBookmark } from "../controller/PostController.js";

const router = express.Router();
router.use(protect);

router.get("/", getBookmarks);
router.put("/:postId", toggleBookmark);

export default router;
