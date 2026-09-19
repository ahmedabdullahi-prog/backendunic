import mongoose from "mongoose";
import dotenv from "dotenv";
import Class from "./model/class.js";
import UniversityStudent from "./model/UniversityStudent.js";
import User from "./model/User.js";
import Registry from "./model/Registry.js";

dotenv.config();
const MONGO_URI = process.env.DATABASEURL;

async function main() {
  await mongoose.connect(MONGO_URI);
  const cls = await Class.findOne({ classCode: /css22o/i });
  console.log('class', cls?._id?.toString(), cls?.classCode, 'students', cls?.students?.length);
  const students = cls?.students?.length ? await UniversityStudent.find({ _id: { $in: cls.students } }).lean() : [];
  console.log('student count', students.length);
  for (const s of students) {
    const user = s.userId ? await User.findById(s.userId).lean() : null;
    const reg = s.registryId ? await Registry.findById(s.registryId).lean() : null;
    console.log(JSON.stringify({
      uSId: s._id.toString(),
      registryId: s.registryId?.toString(),
      userId: s.userId?.toString(),
      userName: user?.fullName || user?.name,
      regName: reg?.fullName,
      regUniversityId: reg?.universityId,
      email: user?.email,
    }, null, 2));
  }
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
