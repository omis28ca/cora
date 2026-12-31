import { getApiToken, setApiToken, startBrowserSession } from "./api.js";

async function start() {
  if (location.pathname === "/signed-out") {
    const root = document.getElementById("app");
    root.className = "p-6";
    root.textContent = "Signed out of CORA. Scan a new sign-in QR code or ";
    const link = document.createElement("a");
    link.href = "/";
    link.textContent = "sign in again";
    link.style.textDecoration = "underline";
    root.append(link);
    return;
  }
  if (window.location.hash.startsWith("#login=")) {
    const code = window.location.hash.slice(7);
    // Remove the single-use secret before Vue Router reads the initial URL.
    window.history.replaceState(null, "", "/");
    const root = document.getElementById("app");
    root.className = "p-6 text-gray-800 dark:text-gray-100";
    root.textContent = "Signing in to CORA…";
    try {
      if (location.protocol !== "https:" || !/^[\w-]{43}$/.test(code)) throw new Error();
      const response = await fetch("/api/phone/redeem", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }), redirect: "error",
      });
      if (response.status !== 204) throw new Error();
      setApiToken("");
    } catch {
      root.textContent = "CORA couldn’t sign you in. Check your home Wi-Fi, then scan a fresh code from Settings on a signed-in device.";
      return;
    }
    root.className = "";
  } else if (getApiToken()) {
    await startBrowserSession(getApiToken()).catch(() => false);
  }
  await import("./bootstrap.js");
}

start();
