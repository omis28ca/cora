import { timingSafeEqual } from "crypto";

export function tokenMatches(provided, expected) {
  if (!expected) return true;
  if (typeof provided !== "string") return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function extractBearerToken(header) {
  const match = /^Bearer\s+(.+)$/i.exec(header || "");
  return match?.[1] || "";
}

export function originAllowed(origin, hostHeader, allowedOrigins = []) {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  if (!hostHeader) return false;
  return origin === `http://${hostHeader}` || origin === `https://${hostHeader}`;
}

