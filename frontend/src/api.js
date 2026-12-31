const TOKEN_KEY = "cora-api-token";
let promptPromise = null;

export function getApiToken() {
  return sessionStorage.getItem(TOKEN_KEY) || "";
}

export function setApiToken(token) {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

// Convert manual HTTPS sign-ins to the same revocable cookie used by QR scans.
export async function startBrowserSession(token) {
  if (!token || location.protocol !== "https:") return false;
  const response = await fetch("/api/access/session", {
    method: "POST", redirect: "error", headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status !== 204) return false;
  setApiToken("");
  return true;
}

async function promptForToken() {
  if (!promptPromise) {
    promptPromise = Promise.resolve(window.prompt("Enter the Cora API token"))
      .then(async (token) => {
        if (token && !(await startBrowserSession(token))) setApiToken(token);
        return token || "";
      })
      .finally(() => {
        promptPromise = null;
      });
  }
  return promptPromise;
}

export async function apiFetch(url, options = {}, allowRetry = true) {
  const token = getApiToken();
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  if (response.status === 401 && allowRetry && (await promptForToken())) {
    return apiFetch(url, options, false);
  }
  return response;
}

export function websocketUrl() {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const url = new URL(`${protocol}://${window.location.host}/ws`);
  const token = getApiToken();
  if (token) url.searchParams.set("token", token);
  return url;
}

