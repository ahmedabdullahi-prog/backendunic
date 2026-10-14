import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  find,
  findOne,
  findOneAndUpdate,
  findOneAndDelete,
} = vi.hoisted(() => ({
  find: vi.fn(),
  findOne: vi.fn(),
  findOneAndUpdate: vi.fn(),
  findOneAndDelete: vi.fn(),
}));

vi.mock("../model/Design.model.js", () => ({
  default: { find, findOne, findOneAndUpdate, findOneAndDelete },
}));

const {
  getDesigns,
  getDesignById,
  updateDesign,
  deleteDesign,
  updatePage,
} = await import("../controller/DesignController.js");

const user = { _id: "owner-1" };

function invoke(handler, { params = {}, body = {} } = {}) {
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(bodyValue) {
        resolve({ statusCode: this.statusCode, body: bodyValue });
      },
    };
    Promise.resolve(handler({ params, body, user }, response)).catch(reject);
  });
}

describe("design ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists only the authenticated user's designs", async () => {
    const designs = [{ id: "design-1", userId: user._id }];
    const sort = vi.fn().mockResolvedValue(designs);
    find.mockReturnValue({ sort });

    const result = await invoke(getDesigns);

    expect(find).toHaveBeenCalledWith({ userId: user._id });
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result.body).toEqual(designs);
  });

  it("does not return another user's design", async () => {
    findOne.mockResolvedValue(null);

    const result = await invoke(getDesignById, { params: { id: "design-2" } });

    expect(findOne).toHaveBeenCalledWith({ _id: "design-2", userId: user._id });
    expect(result.statusCode).toBe(404);
  });

  it("scopes updates to the owner and allows only editable design fields", async () => {
    findOneAndUpdate.mockResolvedValue({ id: "design-1" });

    await invoke(updateDesign, {
      params: { id: "design-1" },
      body: {
        name: "Saved",
        width: 1080,
        height: 1080,
        userId: "attacker",
        pages: [{ canvas_json: "replaced" }],
      },
    });

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "design-1", userId: user._id },
      { $set: { name: "Saved", width: 1080, height: 1080 } },
      { new: true, runValidators: true },
    );
  });

  it("scopes page mutations to a page inside the authenticated user's design", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const design = {
      pages: {
        id: vi.fn(() => ({ canvas_json: "{}", title: "Page 1" })),
      },
      save,
    };
    findOne.mockResolvedValue(design);

    const result = await invoke(updatePage, {
      params: { pageId: "page-1" },
      body: { canvas_json: '{"objects":[]}' },
    });

    expect(findOne).toHaveBeenCalledWith({
      userId: user._id,
      "pages._id": "page-1",
    });
    expect(save).toHaveBeenCalledOnce();
    expect(result.statusCode).toBe(200);
  });

  it("deletes only the authenticated user's design", async () => {
    findOneAndDelete.mockResolvedValue(null);

    const result = await invoke(deleteDesign, { params: { id: "design-2" } });

    expect(findOneAndDelete).toHaveBeenCalledWith({
      _id: "design-2",
      userId: user._id,
    });
    expect(result.statusCode).toBe(404);
  });
});
