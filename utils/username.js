export const normalizeUsername = (value) =>
  typeof value === "string" ? value.trim().replace(/^@/u, "").toLowerCase() : "";

export const isValidUsername = (value) =>
  typeof value === "string" && /^[a-z0-9._]{2,40}$/iu.test(value);
