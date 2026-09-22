<script setup>
import { computed } from "vue";

const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 24 },
});

// Stroke based glyphs so they inherit currentColor and stay crisp when scaled.
const PATHS = {
  pool: [
    "M6 20c1.5 0 1.5-1.2 3-1.2s1.5 1.2 3 1.2 1.5-1.2 3-1.2 1.5 1.2 3 1.2",
    "M6 16.4c1.5 0 1.5-1.2 3-1.2s1.5 1.2 3 1.2 1.5-1.2 3-1.2 1.5 1.2 3 1.2",
    "M8 13V6a2 2 0 0 1 4 0",
    "M16 12.6V6a2 2 0 0 1 4 0",
    "M8 8.5h4",
  ],
  light: ["M9 18h6", "M10 21h4", "M12 3a6 6 0 0 0-3.5 10.9c.6.5.9 1.2.9 1.9V16h5.2v-.2c0-.7.3-1.4.9-1.9A6 6 0 0 0 12 3Z"],
  outlet: ["M4 4h16v16H4z", "M9.5 9.5v2", "M14.5 9.5v2", "M9.5 15.5h5"],
  fan: [
    "M12 12a3 3 0 1 0 0-.01",
    "M12 9.2c0-2.6-.8-4.6-2.4-5.1C7.6 3.5 6.4 5 7 7.1c.5 1.7 2 2.7 5 2.1Z",
    "M14.2 13.5c2.3 1.2 4.4 1.3 5.4 0 1.2-1.5.2-3.2-1.9-3.5-1.8-.2-3.2.8-3.5 3.5Z",
    "M10.6 14.1c-1.9 1.7-2.8 3.6-2 5 .9 1.6 2.9 1.4 3.8-.5.8-1.6.4-3.3-1.8-4.5Z",
  ],
  tv: ["M3 5h18v11H3z", "M8 20h8", "M12 16v4"],
  solar: ["M3 6h18l1.5 10H1.5z", "M8 6l-1.5 10", "M16 6l1.5 10", "M2.6 11h18.8", "M12 16v4", "M8 20h8"],
  thermostat: ["M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0Z", "M12 9v6"],
  lock: ["M6 11h12v9H6z", "M9 11V8a3 3 0 0 1 6 0v3", "M12 15v2"],
  sensor: ["M12 12a2 2 0 1 0 0-.01", "M8.5 8.5a5 5 0 0 0 0 7", "M15.5 8.5a5 5 0 0 1 0 7", "M6 5.5a9 9 0 0 0 0 13", "M18 5.5a9 9 0 0 1 0 13"],
  chip: ["M7 7h10v10H7z", "M4 10h3", "M4 14h3", "M17 10h3", "M17 14h3", "M10 4v3", "M14 4v3", "M10 17v3", "M14 17v3"],
  wifi: ["M2.5 9a15 15 0 0 1 19 0", "M5.5 12.5a10.5 10.5 0 0 1 13 0", "M8.5 16a6 6 0 0 1 7 0", "M12 19.5h.01"],
  plus: ["M12 6v12", "M6 12h12"],
  minus: ["M6 12h12"],
  power: ["M12 4v8", "M7.5 6.8a7 7 0 1 0 9 0"],
  jets: ["M7 12h.01", "M12 8h.01", "M12 16h.01", "M17 12h.01", "M12 12h.01"],
  refresh: ["M20 11a8 8 0 1 0-1.3 5.3", "M20 5v6h-6"],
};

const glyph = computed(() => PATHS[props.name] || PATHS.chip);
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, index) in glyph" :key="index" :d="d" />
  </svg>
</template>

