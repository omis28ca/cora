export function toJsonSafe(value, seen = new WeakSet()) {
  if (value == null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "function" || typeof value === "symbol") return undefined;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return { type: "Buffer", hex: Buffer.from(value).toString("hex") };
  if (value instanceof Map) {
    return Object.fromEntries(
      [...value.entries()].map(([key, entry]) => [String(key), toJsonSafe(entry, seen)])
    );
  }
  if (value instanceof Set) return [...value].map((entry) => toJsonSafe(entry, seen));
  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    const result = Array.isArray(value)
      ? value.map((entry) => toJsonSafe(entry, seen))
      : Object.fromEntries(
          Object.entries(value)
            .map(([key, entry]) => [key, toJsonSafe(entry, seen)])
            .filter(([, entry]) => entry !== undefined)
        );
    seen.delete(value);
    return result;
  }
  return String(value);
}

