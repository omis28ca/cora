<script setup>
import { computed } from "vue";

const props = defineProps({
  name: { type: String, required: true },
  size: { type: [Number, String], default: 24 },
});

// Stroke based glyphs so they inherit currentColor and stay crisp when scaled.
const PATHS = {
  sort: ["M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4"],
  grip: ["M9 6h.5M15 6h.5M9 12h.5M15 12h.5M9 18h.5M15 18h.5"],
  remote: ["M9 2h6a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z", "M10 7h4m-2-2v4m-2 7h4"],
  switch: ["M7 6h10a6 6 0 0 1 0 12H7A6 6 0 0 1 7 6Z", "M17 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6"],
  door: ["M5 21V3h14v18M3 21h18M15 12h.5"],
  water: ["M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13Z", "M8.5 15a3.5 3.5 0 0 0 3.5 3.5"],
  edit: ["M15 5l4 4M4 16L16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1z"],
  pool: [
    "M2 18q2-1.6 4 0t4 0t4 0t4 0t4 0M2 22q2-1.6 4 0t4 0t4 0t4 0t4 0",
    "M6 15l1-10q.5-4 4-3M15 15l1-10q.5-4 4-3M7 7h8.5M6.5 11h8.7",
  ],
  sun: ["M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0", "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"],
  light: ["M9 17C9 14 5 12 5 8a7 7 0 1 1 14 0c0 4-4 6-4 9M9 19h6M9.5 21h5q-2.5 3.5-5 0Z"],
  outlet: ["M6 4h12q2 0 2 2v12q0 2-2 2H6q-2 0-2-2V6q0-2 2-2Z", "M9 8.5v2.5M15 8.5v2.5M11 16q1-4 2 0Z"],
  fan: [
    "M14 13a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    "M11 11C4-2 20-2 13 11M14 13c14-1 6 13-1 2M10 13C-4 12 4 26 11 15",
  ],
  tv: ["M1 5h22v13H1z", "M8 21h8", "M12 18v3"],
  solar: ["M8 3h15l-7 16H1zM13 3L6 19M18 3l-7 16M6 8h15M3.5 14h15M9 19v3"],
  thermostat: ["M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0Z", "M12 9v6"],
  lock: ["M6 11h12v9H6z", "M9 11V8a3 3 0 0 1 6 0v3", "M12 15v2"],
  sensor: ["M12 12a2 2 0 1 0 0-.01", "M8.5 8.5a5 5 0 0 0 0 7", "M15.5 8.5a5 5 0 0 1 0 7", "M6 5.5a9 9 0 0 0 0 13", "M18 5.5a9 9 0 0 1 0 13"],
  chip: ["M7 7h10v10H7z", "M4 10h3", "M4 14h3", "M17 10h3", "M17 14h3", "M10 4v3", "M14 4v3", "M10 17v3", "M14 17v3"],
  wifi: ["M2.5 9a15 15 0 0 1 19 0", "M5.5 12.5a10.5 10.5 0 0 1 13 0", "M8.5 16a6 6 0 0 1 7 0", "M12 19.5h.01"],
  plus: ["M12 6v12", "M6 12h12"],
  minus: ["M6 12h12"],
  power: ["M12 4v8", "M7.5 6.8a7 7 0 1 0 9 0"],
  jets: ["M14 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0M14 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0M7 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M21 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0"],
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
