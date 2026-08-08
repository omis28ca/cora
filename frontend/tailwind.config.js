/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{vue,js}"],
  theme: {
    extend: {
      colors: {
        // A small, deliberate palette instead of default Tailwind blue/gray-500-everywhere.
        brand: {
          50: "#eef7f4",
          100: "#d3ebe3",
          400: "#3f9c82",
          500: "#2f8a70",
          600: "#25705a",
          700: "#1d5747",
        },
      },
    },
  },
  plugins: [],
};
