import { isIP } from "node:net";
import { ipKeyGenerator } from "express-rate-limit";

export const normalizeClientIp = (value) => {
  if (typeof value !== "string") return null;
  const address = value.trim();
  if (isIP(address)) return address;

  const ipv4WithPort = address.match(/^((?:\d{1,3}\.){3}\d{1,3}):(\d{1,5})$/u);
  if (ipv4WithPort && Number(ipv4WithPort[2]) <= 65535 && isIP(ipv4WithPort[1]) === 4) {
    return ipv4WithPort[1];
  }

  const bracketedIpv6 = address.match(/^\[([^\]]+)\](?::\d{1,5})?$/u);
  if (bracketedIpv6 && isIP(bracketedIpv6[1]) === 6) {
    return bracketedIpv6[1];
  }

  return null;
};

export const getRateLimitClientIp = (req) =>
  normalizeClientIp(req.ip) ||
  normalizeClientIp(req.socket?.remoteAddress) ||
  "::";

export const getRateLimitIpKey = (req) => ipKeyGenerator(getRateLimitClientIp(req));
