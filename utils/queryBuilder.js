export const escapeRegex = (str = "") =>
  str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const buildSearchQuery = (search, fields = []) => {
  if (!search?.trim() || !fields.length) return {};
  const regex = new RegExp(escapeRegex(search.trim()), "i");
  return { $or: fields.map((field) => ({ [field]: regex })) };
};

export const pickAllowedFilters = (query, allowedMap) => {
  const filter = {};
  for (const [key, dbField] of Object.entries(allowedMap)) {
    const value = query[key];
    if (value !== undefined && value !== "" && value !== "all") {
      filter[dbField] = value;
    }
  }
  return filter;
};
