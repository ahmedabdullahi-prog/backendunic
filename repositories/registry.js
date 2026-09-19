import Registry from "../model/Registry.js"; // adjust path to match your project

export const registryRepository = {
  /**
   * `password` is `select: false` on the schema, so by default it is
   * NEVER returned from a query — including this one. That's correct
   * for checkUniversityId (which never needs the hash), but
   * confirmUniversityId DOES need it to run bcrypt.compare, so it must
   * opt in explicitly with { includePassword: true }.
   */
  async findByUniversityId(universityId, { includePassword = false } = {}) {
    const formattedId = universityId.trim().toUpperCase();
    const query = Registry.findOne({ universityId: formattedId });
    if (includePassword) {
      query.select("+password");
    }
    return query;
  },

  async create(data) {
    return Registry.create({
      ...data,
      universityId: data.universityId.trim().toUpperCase(),
    });
  },
};

export default registryRepository;