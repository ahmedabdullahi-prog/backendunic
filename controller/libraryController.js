import { catchAsync } from "../utils/catchAsync.js";
import { issueStudentIdentityQr } from "../services/studentIdentityQrService.js";

export const getStudentIdentityQr = catchAsync(async (req, res) => {
  const result = await issueStudentIdentityQr(req.user._id);
  res.json({ success: true, data: result });
});
