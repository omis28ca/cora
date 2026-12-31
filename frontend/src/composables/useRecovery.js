import { onMounted, onUnmounted, ref } from "vue";
import { apiFetch } from "../api.js";

// A single small status request covers both radios. Keep the changing
// countdown local to the page instead of rewriting device snapshots.
export function useRecovery() {
  const recovery = ref(null);
  const now = ref(Date.now());
  let offset = 0;
  let clock;
  let poll;
  let request;

  async function refresh() {
    clearTimeout(poll);
    request?.abort();
    const current = new AbortController();
    request = current;
    try {
      const response = await apiFetch("/api/controllers/recovery", { signal: current.signal }, false);
      if (!response.ok) throw new Error("Recovery unavailable");
      const data = await response.json();
      if (current.signal.aborted) return;
      recovery.value = data.devices;
      offset = data.now - Date.now();
      now.value = data.now;
    } catch {
      if (!current.signal.aborted) recovery.value = {};
    } finally {
      if (!current.signal.aborted) poll = setTimeout(refresh, 4000);
    }
  }

  onMounted(() => {
    refresh();
    clock = setInterval(() => { now.value = Date.now() + offset; }, 1000);
  });
  onUnmounted(() => {
    request?.abort();
    clearInterval(clock);
    clearTimeout(poll);
  });
  return { recovery, now, refresh };
}
