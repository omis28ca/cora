// Send the QR payload directly to qrencode's stdin. Never pass credentials as arguments.
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import dotenv from "dotenv";

const address = process.argv[2];
const { API_TOKEN, PORT = "4000" } = dotenv.parse(readFileSync(new URL("../.env", import.meta.url)));
if (!isIPv4(address) || !API_TOKEN || !/^\d{1,5}$/.test(PORT)) {
  throw new Error("Check the saved LAN address and server/.env API_TOKEN and PORT.");
}

const result = await fetch("http://127.0.0.1:" + PORT + "/api/phone/issue", {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(5000),
  headers: { Authorization: "Bearer " + API_TOKEN, "Content-Type": "application/json" },
  body: JSON.stringify({ address }),
});
if (!result.ok) throw new Error("Could not issue QR sign-in. Check CORA version and server/.env.");
const { code } = await result.json();
if (!/^[\w-]{43}$/.test(code)) throw new Error("Unexpected login response");
process.stdout.write("https://" + address + ":8443/#login=" + code);
