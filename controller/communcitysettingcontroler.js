import User from "../model/User.js";
import fs from "fs";
import { deleteCloudinaryResource } from "../utils/cloudinaryFiles.js";
import { isValidUsername, normalizeUsername } from "../utils/username.js";

// NOTE: this assumes your User schema is extended with:
//   bio: { type: String, maxlength: 280, default: "" },
//   skills: { type: [String], default: [] },
//   notificationPrefs: {
//     groupPosts: { type: Boolean, default: true },
//     commentsReplies: { type: Boolean, default: true },
//     newMessages: { type: Boolean, default: true },
//     meetingReminders: { type: Boolean, default: true },
//     assignmentNotifications: { type: Boolean, default: true },
//   },
//   privacyPrefs: {
//     showOnlineStatus: { type: Boolean, default: true },
//     allowMessagesFrom: { type: String, enum: ["groups", "nobody"], default: "groups" },
//   }
// Add these fields to your User model before wiring this controller in.

const SETTINGS_SELECT = "bio skills username notificationPrefs privacyPrefs";

export const getSettings = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select(SETTINGS_SELECT).lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    res.json({
      success: true,
      settings: {
        bio: user.bio ?? "",
        skills: user.skills ?? [],
        username: user.username ?? null,
        notifications: user.notificationPrefs ?? {},
        privacy: user.privacyPrefs ?? {},
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to load settings", error: err.message });
  }
};

export const updateProfileSettings = async (req, res) => {
  try {
    const update = {};
    if (req.body.username !== undefined) {
      if (typeof req.body.username !== "string") {
        return res.status(400).json({ success: false, message: "Username must be text." });
      }
      const username = normalizeUsername(req.body.username);
      if (username && !isValidUsername(username)) {
        return res.status(400).json({
          success: false,
          message: "Username must be 2–40 letters, numbers, periods, or underscores.",
        });
      }
      if (username) {
        const conflict = await User.findOne({
          username,
          _id: { $ne: req.user._id },
        }).select("_id").lean();
        if (conflict) {
          return res.status(409).json({ success: false, message: "That username is already in use." });
        }
      }
      update.username = username || null;
    }
    if (req.body.displayName !== undefined) update.displayName = req.body.displayName.trim();
    if (req.body.name !== undefined) update.name = req.body.name.trim();
    if (req.body.phone !== undefined) update.phone = req.body.phone.trim();
    if (req.body.department !== undefined) update.department = req.body.department.trim();
    if (req.body.preferredLanguage !== undefined && ["en", "so"].includes(req.body.preferredLanguage)) {
      update.preferredLanguage = req.body.preferredLanguage;
    }
    if (req.body.bio !== undefined) update.bio = req.body.bio.slice(0, 280);
    if (req.body.skills !== undefined) {
      if (Array.isArray(req.body.skills)) {
        update.skills = req.body.skills;
      } else {
        try { update.skills = JSON.parse(req.body.skills); } catch { update.skills = [req.body.skills]; }
      }
    }

    if (req.file) {
      const current = await User.findById(req.user._id).select("photo avatar photoPublicId");

      if (current?.photoPublicId) {
        await deleteCloudinaryResource(current.photoPublicId, "image", "upload");
      } else {
        const oldPhoto = current?.photo || current?.avatar;
        if (oldPhoto && oldPhoto.startsWith("uploads/")) {
          fs.unlink(oldPhoto, () => {});
        }
      }

      const photoPath = req.file.path.replace(/\\/g, "/");
      update.photo = photoPath;
      update.avatar = photoPath;
      update.photoPublicId = req.file.filename;
    }

    const user = await User.findByIdAndUpdate(req.user._id, update, { returnDocument: "after" })
      .select("name email phone displayName username avatar photo photoPublicId role department universityId studentId semester bio skills preferredLanguage isUniversityVerified universityVerified provider googleId");

    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    res.json({ success: true, user });
  } catch (err) {
    if (err.code === 11000 && (err.keyPattern?.username || err.keyValue?.username)) {
      return res.status(409).json({ success: false, message: "That username is already in use." });
    }
    res.status(500).json({ success: false, message: "Failed to update profile", error: err.message });
  }
};

export const updateNotificationSettings = async (req, res) => {
  try {
    const {
      groupPosts, commentsReplies, newMessages, meetingReminders, assignmentNotifications,
    } = req.body;

    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        notificationPrefs: {
          groupPosts, commentsReplies, newMessages, meetingReminders, assignmentNotifications,
        },
      },
      { returnDocument: "after" }
    ).select("notificationPrefs");

    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    res.json({ success: true, notifications: user.notificationPrefs });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update notifications", error: err.message });
  }
};

export const updatePrivacySettings = async (req, res) => {
  try {
    const { showOnlineStatus, allowMessagesFrom } = req.body;
    if (allowMessagesFrom && !["groups", "nobody"].includes(allowMessagesFrom)) {
      return res.status(400).json({ success: false, message: "Invalid allowMessagesFrom value" });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { privacyPrefs: { showOnlineStatus, allowMessagesFrom } },
      { returnDocument: "after" }
    ).select("privacyPrefs");

    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    res.json({ success: true, privacy: user.privacyPrefs });
  } catch (err) {
    res.status(500).json({ success: false, message: "Failed to update privacy settings", error: err.message });
  }
};
