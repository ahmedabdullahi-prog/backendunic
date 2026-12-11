const normalizeClientIdList = (value) => {
    if (!value) return [];

    return String(value)
        .split(/[,\s]+/u)
        .map((entry) => entry.trim())
        .filter(Boolean);
};

export const resolveGoogleClientIds = (env = process.env) => {
    const ids = [
        env?.GOOGLE_CLIENT_ID,
        env?.VITE_GOOGLE_CLIENT_ID,
        env?.GOOGLE_WEB_CLIENT_ID,
        env?.GOOGLE_CLIENT_IDS,
    ]
        .flatMap((value) => normalizeClientIdList(value))
        .filter(Boolean);

    return [...new Set(ids)];
};

const isProductionEnvironment = (env) =>
    env?.NODE_ENV === "production" ||
    env?.RENDER === "true" ||
    env?.VERCEL === "1" ||
    Boolean(env?.WEBSITE_SITE_NAME || env?.WEBSITE_INSTANCE_ID);

export const resolveGoogleCallbackUrl = (env = process.env) => {
    const explicit = env?.GOOGLE_CALLBACK_URL?.trim();
    const isProduction = isProductionEnvironment(env);

    if (explicit) {
        let callback;
        try {
            callback = new URL(explicit);
        } catch {
            throw new Error("GOOGLE_CALLBACK_URL must be an absolute HTTP(S) URL.");
        }

        if (
            !["http:", "https:"].includes(callback.protocol) ||
            !callback.hostname ||
            callback.username ||
            callback.password ||
            callback.search ||
            callback.hash ||
            callback.pathname !== "/api/v1/auth/google/callback" ||
            (!callback.hostname.includes(".") && callback.hostname !== "localhost") ||
            (isProduction && (callback.protocol !== "https:" || callback.hostname === "localhost"))
        ) {
            throw new Error("GOOGLE_CALLBACK_URL is not valid for this environment.");
        }

        return callback.toString().replace(/\/+$/u, "");
    }

    if (isProduction) {
        return "https://apii.unicores.tech/api/v1/auth/google/callback";
    }

    return "http://localhost:8080/api/v1/auth/google/callback";
};

export const resolveFrontendUrl = (env = process.env) => {
    const candidate = (env?.CLIENT_URL || env?.FRONTEND_URL || "").trim();
    const isProduction = isProductionEnvironment(env);
    const allowedProductionHosts = new Set(["unicores.tech", "www.unicores.tech"]);

    if (!isProduction) {
        if (candidate) {
            try {
                const localUrl = new URL(candidate);
                if (
                    localUrl.protocol === "http:" &&
                    ["localhost", "127.0.0.1"].includes(localUrl.hostname) &&
                    !localUrl.username &&
                    !localUrl.password &&
                    !localUrl.search &&
                    !localUrl.hash
                ) {
                    return localUrl.origin;
                }
            } catch {
                throw new Error("CLIENT_URL or FRONTEND_URL must be a valid local HTTP URL in development.");
            }
        }
        return "http://localhost:5173";
    }

    const productionUrl = candidate ? new URL(candidate) : new URL("https://www.unicores.tech");
    if (
        productionUrl.protocol !== "https:" ||
        !allowedProductionHosts.has(productionUrl.hostname.toLowerCase()) ||
        productionUrl.username ||
        productionUrl.password ||
        productionUrl.search ||
        productionUrl.hash
    ) {
        throw new Error("CLIENT_URL or FRONTEND_URL must use an approved UniCORE production frontend origin.");
    }
    return productionUrl.hostname.toLowerCase() === "unicores.tech"
        ? "https://www.unicores.tech"
        : productionUrl.origin;
};

export const resolveGoogleClientId = (env = process.env) => {
    return resolveGoogleClientIds(env)[0] || null;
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
