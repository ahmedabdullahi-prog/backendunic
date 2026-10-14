import Design from "../model/Design.model.js";

// CREATE DESIGN
export const createDesign = async (req, res) => {
  try {
    const { name, canvas_json, width, height } = req.body;
    const userId = req.user ? req.user._id : null;
    
    const design = new Design({
      userId,
      name: name || "Untitled Design",
      canvas_json: canvas_json || "{}",
      width: width || 1080,
      height: height || 1080,
      pages: [{ title: "Page 1", canvas_json: canvas_json || "{}", sort_order: 0 }]
    });
    
    await design.save();
    res.status(201).json(design);
  } catch (error) {
    console.error("Create Design Error:", error);
    res.status(500).json({ error: "Failed to create design" });
  }
};

// GET ALL DESIGNS
export const getDesigns = async (req, res) => {
  try {
    const designs = await Design.find({ userId: req.user._id }).sort({ createdAt: -1 });
    res.status(200).json(designs);
  } catch (error) {
    console.error("Get Designs Error:", error);
    res.status(500).json({ error: "Failed to get designs" });
  }
};

// GET DESIGN BY ID (with pages)
export const getDesignById = async (req, res) => {
  try {
    const design = await Design.findOne({ _id: req.params.id, userId: req.user._id });
    if (!design) return res.status(404).json({ error: "Not found" });
    res.status(200).json(design);
  } catch (error) {
    res.status(500).json({ error: "Failed" });
  }
};

// UPDATE DESIGN
export const updateDesign = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = {};
    for (const field of ["name", "canvas_json", "width", "height", "thumbnail_url"]) {
      if (Object.hasOwn(req.body, field)) updateData[field] = req.body[field];
    }
    const design = await Design.findOneAndUpdate(
      { _id: id, userId: req.user._id },
      { $set: updateData },
      { new: true, runValidators: true },
    );
    if (!design) return res.status(404).json({ error: "Design not found" });
    
    res.status(200).json(design);
  } catch (error) {
    res.status(500).json({ error: "Failed to update design" });
  }
};

// DELETE DESIGN
export const deleteDesign = async (req, res) => {
  try {
    const design = await Design.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!design) return res.status(404).json({ error: "Design not found" });
    res.status(200).json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: "Failed to delete design" });
  }
};

// GET TEMPLATES (Mock)
export const getTemplates = async (req, res) => {
  res.status(200).json([]);
};

// POST PAGE
export const addPage = async (req, res) => {
  try {
    const { id } = req.params;
    const design = await Design.findOne({ _id: id, userId: req.user._id });
    if (!design) return res.status(404).json({ error: "Not found" });
    
    const sort_order = req.body.after_sort_order !== undefined ? req.body.after_sort_order + 1 : design.pages.length;
    design.pages.push({ title: `Page ${design.pages.length + 1}`, canvas_json: "{}", sort_order });
    
    await design.save();
    res.status(201).json(design.pages[design.pages.length - 1]);
  } catch (error) {
    res.status(500).json({ error: "Failed" });
  }
};

// PUT PAGE
export const updatePage = async (req, res) => {
  try {
    const { pageId } = req.params;
    const design = await Design.findOne({
      userId: req.user._id,
      "pages._id": pageId,
    });
    if (!design) return res.status(404).json({ error: "Not found" });
    
    const page = design.pages.id(pageId);
    if (req.body.canvas_json) page.canvas_json = req.body.canvas_json;
    if (req.body.title) page.title = req.body.title;
    
    await design.save();
    res.status(200).json(page);
  } catch (error) {
    res.status(500).json({ error: "Failed" });
  }
};

// DUPLICATE PAGE
export const duplicatePage = async (req, res) => {
  try {
    const { pageId } = req.params;
    const design = await Design.findOne({
      userId: req.user._id,
      "pages._id": pageId,
    });
    if (!design) return res.status(404).json({ error: "Not found" });
    
    const page = design.pages.id(pageId);
    design.pages.push({ 
      title: `${page.title} (Copy)`, 
      canvas_json: page.canvas_json, 
      sort_order: page.sort_order + 1 
    });
    
    await design.save();
    res.status(201).json(design.pages[design.pages.length - 1]);
  } catch (error) {
    res.status(500).json({ error: "Failed" });
  }
};

// DELETE PAGE
export const deletePage = async (req, res) => {
  try {
    const { pageId } = req.params;
    const design = await Design.findOne({
      userId: req.user._id,
      "pages._id": pageId,
    });
    if (!design) return res.status(404).json({ error: "Not found" });
    
    design.pages.pull(pageId);
    await design.save();
    res.status(200).json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: "Failed" });
  }
};
