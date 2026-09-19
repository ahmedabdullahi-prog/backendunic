import { describe, it, expect } from "vitest";
import {
    buildGoogleTokenInfoCandidates,
    resolveGoogleClientId,
    resolveGoogleClientIds,
} from "../utils/googleAuthConfig.js";

describe("resolveGoogleClientId", () => {
    it("falls back to VITE_GOOGLE_CLIENT_ID when GOOGLE_CLIENT_ID is missing", () => {
        const env = { VITE_GOOGLE_CLIENT_ID: "frontend-client-id" };

        expect(resolveGoogleClientId(env)).toBe("frontend-client-id");
    });

    it("uses the client ID from the frontend request when provided", () => {
        const env = { GOOGLE_CLIENT_ID: "server-client-id" };

        expect(resolveGoogleClientIds(env, "frontend-client-id")).toEqual([
            "frontend-client-id",
            "server-client-id",
        ]);
    });

    it("returns null when no Google client ID is configured", () => {
        expect(resolveGoogleClientId({})).toBeNull();
    });
});

describe("buildGoogleTokenInfoCandidates", () => {
    it("prefers access-token lookups for access tokens", () => {
        const candidates = buildGoogleTokenInfoCandidates({ token: "ya29.test-token", tokenType: "access_token" });

        expect(candidates.map((candidate) => candidate.kind)).toEqual(["access_token", "id_token"]);
    });

    it("includes an id-token fallback for regular Google credentials", () => {
        const candidates = buildGoogleTokenInfoCandidates({ token: "eyJhbGciOiJSUzI1NiIsImtpZCI6InRlc3QifQ", tokenType: "id_token" });

        expect(candidates.map((candidate) => candidate.kind)).toEqual(["id_token"]);
    });
});
