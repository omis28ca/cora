import { defineStore } from "pinia";
import { darkModeKey } from "../config.js";

export const useDarkModeStore = defineStore("darkMode", {
  state: () => ({
    isEnabled: localStorage.getItem(darkModeKey) === "1",
  }),
  actions: {
    set(value) {
      this.isEnabled = value;
      localStorage.setItem(darkModeKey, value ? "1" : "0");
      document.documentElement.classList.toggle("dark", value);
    },
    toggle() {
      this.set(!this.isEnabled);
    },
  },
});
