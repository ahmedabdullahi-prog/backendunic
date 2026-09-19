import mongoose from "mongoose";
import dotenv from "dotenv";
import Class from "./model/class.js";
import Course from "./model/course.js";
import UniversityStudent from "./model/UniversityStudent.js";
import Registry from "./model/Registry.js";
import User from "./model/User.js";

dotenv.config();
const MONGO_URI = process.env.DATABASEURL;

async function main(){
  await mongoose.connect(MONGO_URI);
  const cls = await Class.findOne({ classCode: /css22o/i }).populate('courseId','title courseCode').lean();
  if(!cls){ console.log('class not found'); process.exit(1);} 
  const studentIds = cls.students || [];
  const students = await UniversityStudent.find({ _id: { $in: studentIds } }).select('registryId userId createdAt').lean();
  const registryIds = students.map(s=>s.registryId).filter(Boolean);
  const userIds = students.map(s=>s.userId).filter(Boolean);
  const registries = await Registry.find({ _id: { $in: registryIds } }).select('_id universityId fullName isClaimed').lean();
  const users = await User.find({ _id: { $in: userIds } }).select('_id fullName name email registryId isUniversityVerified').lean();
  const regById = new Map(registries.map(r=>[String(r._id), r]));
  const userById = new Map(users.map(u=>[String(u._id), u]));
  const out = students.map(s=>{
    const reg = s.registryId ? regById.get(String(s.registryId)) : null;
    const user = s.userId ? userById.get(String(s.userId)) : null;
    return {
      _id: String(s._id),
      universityId: reg?.universityId || user?.universityId || '',
      fullName: reg?.fullName || user?.fullName || user?.name || 'Unknown student',
      isClaimed: reg?.isClaimed ?? false,
      userPresent: !!user,
      userId: user?._id ? String(user._id) : null,
      registryId: reg?._id ? String(reg._id) : null,
    };
  });
  console.log(JSON.stringify({ class: { id: String(cls._id), code: cls.classCode, course: cls.courseId }, students: out }, null, 2));
  await mongoose.disconnect();
}

main().catch(err=>{ console.error(err); process.exit(1); });
