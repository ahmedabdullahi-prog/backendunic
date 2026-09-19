import UniversityStudent from "../model/UniversityStudent.js";
import Teacher from "../model/Teacher.js";

export const getAcademicProfile = async (user) => {
  const student = await UniversityStudent.findOne({ userId: user._id })
    .populate("registryId")
    .populate("classes")
    .populate("enrolledCourses")
    .lean();
  if (student) {
    return {
      kind: "student",
      profile: {
        ...student,
        department: student.registryId?.department || null,
        semester: student.registryId?.semester || null,
      },
    };
  }

  const teacher = await Teacher.findOne({ userId: user._id })
    .populate("registryId")
    .populate("classes")
    .populate("courses")
    .lean();
  if (teacher) {
    return {
      kind: "teacher",
      profile: {
        ...teacher,
        department: teacher.registryId?.department || null,
      },
    };
  }

  return null;
};