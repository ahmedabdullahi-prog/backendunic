export function getFrontendUrl(req) {
  if (process.env.FRONTEND_URL) return process.env.FRONTEND_URL.replace(/\/+$/, "");

  const host = (req.get("host") || "").split(":")[0];
  if (
    process.env.NODE_ENV !== "production" &&
    /^(localhost|127\.0\.0\.1)$/i.test(host)
  ) {
    return "http://localhost:5173";
  }

  return process.env.NODE_ENV === "production"
    ? "https://www.unicores.tech"
    : `${req.protocol}://${req.get("host")}`;
}
