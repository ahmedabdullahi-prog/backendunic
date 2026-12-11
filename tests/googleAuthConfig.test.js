import { describe, it, expect } from "vitest";
import {
    buildGoogleTokenInfoCandidates,
    resolveGoogleCallbackUrl,
    resolveGoogleClientId,
    resolveGoogleClientIds,
    resolveFrontendUrl,
} from "../utils/googleAuthConfig.js";

describe("resolveGoogleCallbackUrl", () => {
    it("uses a valid explicit local callback URL", () => {
        expect(resolveGoogleCallbackUrl({
            NODE_ENV: "development",
            GOOGLE_CALLBACK_URL: "http://localhost:3000/api/v1/auth/google/callback",
        })).toBe("http://localhost:3000/api/v1/auth/google/callback");
    });

    it("uses the approved production callback when none is configured", () => {
        expect(resolveGoogleCallbackUrl({ NODE_ENV: "production" }))
            .toBe("https://apii.unicores.tech/api/v1/auth/google/callback");
        expect(resolveGoogleCallbackUrl({
            NODE_ENV: "production",
            GOOGLE_CALLBACK_URL: "https://apii.unicores.tech/api/v1/auth/google/callback",
        })).toBe("https://apii.unicores.tech/api/v1/auth/google/callback");
    });

    it("ignores the malformed legacy SERVER_URL value in development", () => {
        expect(resolveGoogleCallbackUrl({
            NODE_ENV: "development",
            SERVER_URL: "https://api/techpathai.tech",
        })).toBe("http://localhost:8080/api/v1/auth/google/callback");
    });

    it("rejects malformed explicit callback hosts", () => {
        expect(() => resolveGoogleCallbackUrl({
            NODE_ENV: "development",
            GOOGLE_CALLBACK_URL: "https://api/techpathai.tech/api/v1/auth/google/callback",
        })).toThrow("GOOGLE_CALLBACK_URL is not valid for this environment.");
    });

    it("rejects localhost callbacks in production", () => {
        expect(() => resolveGoogleCallbackUrl({
            NODE_ENV: "production",
            GOOGLE_CALLBACK_URL: "http://localhost:3000/api/v1/auth/google/callback",
        })).toThrow("GOOGLE_CALLBACK_URL is not valid for this environment.");
    });
});

describe("resolveGoogleClientId", () => {
    it("falls back to VITE_GOOGLE_CLIENT_ID when GOOGLE_CLIENT_ID is missing", () => {
        const env = { VITE_GOOGLE_CLIENT_ID: "frontend-client-id" };

        expect(resolveGoogleClientId(env)).toBe("frontend-client-id");
    });

    it("does not trust client IDs supplied by the frontend request", () => {
        const env = { GOOGLE_CLIENT_ID: "server-client-id" };

        expect(resolveGoogleClientIds(env, "frontend-client-id")).toEqual([
            "server-client-id",
        ]);
    });

    it("returns null when no Google client ID is configured", () => {
        expect(resolveGoogleClientId({})).toBeNull();
    });
});

describe("resolveFrontendUrl", () => {
    it("does not reuse a production frontend URL in local development", () => {
        expect(resolveFrontendUrl({
            NODE_ENV: "development",
            FRONTEND_URL: "https://unicores.tech",
        })).toBe("http://localhost:5173");
    });

    it("uses an explicitly configured local frontend origin", () => {
        expect(resolveFrontendUrl({
            NODE_ENV: "development",
            CLIENT_URL: "http://localhost:5173",
            FRONTEND_URL: "https://unicores.tech",
        })).toBe("http://localhost:5173");
    });

    it("uses the approved production frontend domain", () => {
        expect(resolveFrontendUrl({
            NODE_ENV: "production",
            FRONTEND_URL: "https://www.unicores.tech",
        })).toBe("https://www.unicores.tech");
    });

    it("uses the canonical frontend URL for Azure when NODE_ENV is unset", () => {
        expect(resolveFrontendUrl({
            WEBSITE_SITE_NAME: "unicore-api",
        })).toBe("https://www.unicores.tech");
    });

    it("canonicalizes the apex production domain to the configured frontend host", () => {
        expect(resolveFrontendUrl({
            NODE_ENV: "production",
            FRONTEND_URL: "https://unicores.tech",
        })).toBe("https://www.unicores.tech");
    });

    it("rejects unapproved frontend domains in production", () => {
        expect(() => resolveFrontendUrl({
            NODE_ENV: "production",
            FRONTEND_URL: "https://attacker.example",
        })).toThrow("CLIENT_URL or FRONTEND_URL must use an approved UniCORE production frontend origin.");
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
