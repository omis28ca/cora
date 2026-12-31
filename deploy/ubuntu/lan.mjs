import { networkInterfaces } from "node:os";
import { isIPv4 } from "node:net";
import { fileURLToPath } from "node:url";

export function selectLan(requested, interfaces = networkInterfaces()) {
  const candidates = [];
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (!requested && /^(lo$|docker|br-|veth|virbr|wg|tun|tailscale|zt)/.test(name)) continue;
    for (const { address, internal, cidr } of addresses) {
      if (internal || !isIPv4(address) || !cidr || (requested && requested !== address)) continue;
      const [a, b] = address.split(".").map(Number);
      const minimum = a === 10 ? 8 : a === 172 && b >= 16 && b <= 31 ? 12 : a === 192 && b === 168 ? 16 : 0;
      const prefix = Number(cidr.split("/")[1]);
      if (!minimum || !Number.isInteger(prefix) || prefix < minimum || prefix > 30) continue;
      const network = address.split(".").map((octet, i) =>
        Number(octet) & (255 << Math.max(0, Math.min(8, (i + 1) * 8 - prefix)))
      ).join(".");
      candidates.push({ address, subnet: network + "/" + prefix });
    }
  }
  if (candidates.length !== 1) {
    throw new Error("Select one assigned private home network address with --lan-ip (see ip -4 addr). " +
      candidates.map(item => item.address).join(", "));
  }
  return candidates[0];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { address, subnet } = selectLan(process.argv[2]);
    console.log(address, subnet);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
