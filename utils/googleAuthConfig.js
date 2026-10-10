const normalizeClientIdList = (value) => {
    if (!value) return [];

    return String(value)
        .split(/[,\s]+/u)
        .map((entry) => entry.trim())
        .filter(Boolean);
};

export const resolveGoogleClientIds = (env = process.env, requestedClientId = null) => {
    const ids = [
        env?.GOOGLE_CLIENT_ID,
        env?.VITE_GOOGLE_CLIENT_ID,
        env?.GOOGLE_WEB_CLIENT_ID,
        env?.GOOGLE_CLIENT_IDS,
    ]
        .flatMap((value) => normalizeClientIdList(value))
        .filter(Boolean);

    const unique = [...new Set(ids)];
    const requested = typeof requestedClientId === "string" ? requestedClientId.trim() : "";

    if (!requested) {
        return unique;
    }

    if (!unique.includes(requested)) {
        return [requested, ...unique];
    }

    return [requested, ...unique.filter((id) => id !== requested)];
};

export const resolveGoogleCallbackUrl = (env = process.env) => {
    const explicit = env?.GOOGLE_CALLBACK_URL?.trim();
    if (explicit) return explicit.replace(/\/+$/u, "");

    const serverUrl = String(env?.SERVER_URL || "").trim().replace(/\/+$/u, "");
    if (serverUrl) {
        return `${serverUrl}/api/v1/auth/google/callback`;
    }

    if (env?.NODE_ENV === "production") {
        return "https://api.unicores.tech/api/v1/auth/google/callback";
    }

    return "http://localhost:3000/api/v1/auth/google/callback";
};

export const resolveFrontendUrl = (env = process.env) => {
    const explicit = (env?.CLIENT_URL || env?.FRONTEND_URL || "").trim().replace(/\/+$/u, "");
    if (explicit) return explicit;
    if (env?.NODE_ENV === "production") return "https://unicores.tech";
    return "http://localhost:5173";
};

export const resolveGoogleClientId = (env = process.env, requestedClientId = null) => {
    return resolveGoogleClientIds(env, requestedClientId)[0] || null;
};

export const normalizeGoogleCredentialInput = (input) => {
    if (typeof input === "string") {
        const trimmed = input.trim();
        if (!trimmed) {
            return null;
        }

        if (/^ya\d+\./iu.test(trimmed) || /^1\/\//u.test(trimmed)) {
            return { token: trimmed, tokenType: "access_token" };
        }

        return { token: trimmed, tokenType: "id_token" };
    }

    if (input && typeof input === "object") {
        const candidates = [
            input.credential,
            input.idToken,
            input.accessToken,
            input.token,
            input.googleCredential,
        ];

        for (const candidate of candidates) {
            if (typeof candidate === "string" && candidate.trim()) {
                const trimmed = candidate.trim();
                if (/^ya\d+\./iu.test(trimmed) || /^1\/\//u.test(trimmed)) {
                    return { token: trimmed, tokenType: "access_token" };
                }

                return { token: trimmed, tokenType: "id_token" };
            }
        }
    }

    return null;
};

export const buildGoogleTokenInfoCandidates = (normalizedCredential) => {
    if (!normalizedCredential?.token) {
        return [];
    }

    const token = normalizedCredential.token;
    const useAccessToken = normalizedCredential.tokenType === "access_token"
        || /^ya\d+\./iu.test(token)
        || /^1\/\//u.test(token);

    const candidates = [];

    if (useAccessToken) {
        candidates.push({ kind: "access_token", params: { access_token: token } });
    }

    candidates.push({ kind: "id_token", params: { id_token: token } });

    return candidates;
};
