import Rubric    from "../model/Rubric.js";
import { AppError }   from "../utils/AppError.js";
import { catchAsync }  from "../utils/catchAsync.js";

export const listRubrics = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const rubrics = await Rubric.find({ teacherId }).sort({ updatedAt: -1 }).lean();
  res.json({ status: "success", data: { rubrics } });
});

export const createRubric = catchAsync(async (req, res) => {
  const teacherId = req.user._id;
  const rubric = await Rubric.create({ ...req.body, teacherId });
  res.status(201).json({ status: "success", data: { rubric } });
});

export const updateRubric = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;
  const rubric = await Rubric.findOneAndUpdate(
    { _id: id, teacherId },
    { $set: req.body },
    { returnDocument: "after", runValidators: true }
  );
  if (!rubric) throw new AppError("Rubric not found", 404);
  res.json({ status: "success", data: { rubric } });
});

export const deleteRubric = catchAsync(async (req, res) => {
  const { id } = req.params;
  const teacherId = req.user._id;
  const rubric = await Rubric.findOneAndDelete({ _id: id, teacherId });
  if (!rubric) throw new AppError("Rubric not found", 404);
  res.json({ status: "success", message: "Rubric deleted" });
});
