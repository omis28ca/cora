import { readonly, ref } from "vue";

const notices = ref([]);
let nextId = 1;

function removeNotice(id) {
  notices.value = notices.value.filter((notice) => notice.id !== id);
}

function pushNotice(message, tone = "info", durationMs = 2200) {
  if (!message) return null;
  const id = nextId++;
  notices.value = [...notices.value, { id, message: String(message), tone: tone || "info" }];
  if (durationMs > 0) {
    setTimeout(() => removeNotice(id), durationMs);
  }
  return id;
}

function clearNotices() {
  notices.value = [];
}

export function useNotice() {
  return {
    show: pushNotice,
    clear: clearNotices,
    remove: removeNotice,
  };
}

export function useNoticeCenter() {
  return {
    notices: readonly(notices),
    remove: removeNotice,
  };
}

