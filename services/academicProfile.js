import UniversityStudent from "../model/UniversityStudent.js";
import Teacher from "../model/Teacher.js";
import Class from "../model/class.js";
import Course from "../model/course.js";

export const getAcademicProfile = async (user) => {
  const userId = user.userId || user._id;
  const linkQuery = user.registryId
    ? { $or: [{ userId }, { registryId: user.registryId }] }
    : { userId };
  const student = user.role === "student"
    ? await UniversityStudent.findOne(linkQuery)
      .populate("registryId")
      .populate("enrolledCourses")
      .lean()
    : null;
  if (student) {
    const classes = await Class.find({
      status: "active",
      $or: [
        { _id: { $in: student.classes || [] } },
        { students: student._id },
      ],
    }).populate("courseId").lean();
    return {
      kind: "student",
      profile: {
        ...student,
        classes,
        department: student.registryId?.department || null,
        semester: student.registryId?.semester || null,
      },
    };
  }

  const teacher = user.role === "teacher"
    ? await Teacher.findOne(linkQuery)
      .populate("registryId")
      .populate("courses")
      .lean()
    : null;
  if (teacher) {
    const [classes, coordinatedCourses] = await Promise.all([
      Class.find({
        status: "active",
        $or: [
          { _id: { $in: teacher.classes || [] } },
          { teacherId: teacher._id },
        ],
      }).populate("courseId").lean(),
      Course.find({ coordinator: teacher._id, status: "active" }).lean(),
    ]);
    return {
      kind: "teacher",
      profile: {
        ...teacher,
        classes,
        courses: [
          ...(teacher.courses || []),
          ...coordinatedCourses.filter((course) =>
            !(teacher.courses || []).some((assigned) => assigned._id.toString() === course._id.toString())
          ),
        ],
        department: teacher.registryId?.department || null,
      },
    };
  }

  return null;
};