export const requireUniversityVerification = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: "Not authorized" });
  }

  if (req.user.role === "admin") return next();

  if (!req.user.isUniversityVerified) {
    return res.status(403).json({
      message: "University verification required",
      code: "UNVERIFIED",
    });
  }

  next();
};

export const requireActiveUser = (req, res, next) => {
  if (req.user.status !== "active") {
    return res.status(403).json({
      message: `Account is ${req.user.status}`,
    });
  }
  next();
};

export const checkOwnership = (getOwnerId) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: "Not authorized" });
    }

    if (["admin", "librarian"].includes(req.user.role)) {
      return next();
    }

    const ownerId = getOwnerId(req)?.toString();
    const userId = req.user._id.toString();

    if (ownerId !== userId) {
      return res.status(403).json({
        message: "Not your resource",
      });
    }

    next();
  };
};