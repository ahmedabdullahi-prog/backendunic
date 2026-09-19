import { describe, it, expect } from "vitest";
import { normalizeGoogleCredentialInput } from "../utils/googleAuthConfig.js";

describe("normalizeGoogleCredentialInput", () => {
    it("returns a plain ID token unchanged", () => {
        expect(normalizeGoogleCredentialInput("id-token-value")).toEqual({
            token: "id-token-value",
            tokenType: "id_token",
        });
    });

    it("extracts the credential from an object payload", () => {
        expect(normalizeGoogleCredentialInput({ credential: "id-token-value" })).toEqual({
            token: "id-token-value",
            tokenType: "id_token",
        });
    });

    it("detects access-token payloads", () => {
        expect(normalizeGoogleCredentialInput({ accessToken: "ya29.access-token" })).toEqual({
            token: "ya29.access-token",
            tokenType: "access_token",
        });
    });
});
