import { resolveFrontendUrl } from "./googleAuthConfig.js";

export function getFrontendUrl(_req, env = process.env) {
  return resolveFrontendUrl(env);
}
