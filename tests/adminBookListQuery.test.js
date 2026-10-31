import { describe, it, expect } from "vitest";
import { buildBookListQuery } from "../services/adminService.js";

describe("buildBookListQuery", () => {
    it("builds a default query for the admin books list", () => {
        const result = buildBookListQuery({});

        expect(result.filter).toEqual({});
        expect(result.pagination).toEqual({ page: 1, limit: 10 });
        expect(result.sort).toEqual({ createdAt: -1 });
    });

    it("applies search, format, status, and category filters", () => {
        const result = buildBookListQuery({
            page: 2,
            limit: 5,
            search: "math",
            format: "both",
            status: "active",
            category: "science",
            sortBy: "title",
            sortDir: "asc",
        });

        expect(result.filter).toEqual({
            $or: [
                { title: /math/i },
                { author: /math/i },
                { isbn: /math/i },
                { bookIdentifier: /math/i },
                { publisher: /math/i },
                { category: /math/i },
            ],
            format: "both",
            status: "active",
            category: "science",
        });
        expect(result.pagination).toEqual({ page: 2, limit: 5 });
        expect(result.sort).toEqual({ title: 1 });
    });

    it("searches by book identifier", () => {
        const result = buildBookListQuery({ search: "BK-100" });

        expect(result.filter.$or).toContainEqual({ bookIdentifier: /BK-100/i });
    });

    it("searches by publisher", () => {
        const result = buildBookListQuery({ search: "Northwind Press" });

        expect(result.filter.$or).toContainEqual({ publisher: /Northwind Press/i });
    });
});
