export const resolveUniversityVerification = (user) => {
  if (user?.isUniversityVerified === true || user?.universityVerified === true) return true;
  if (user?.isUniversityVerified === false || user?.universityVerified === false) return false;
  return null;
};
