import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "KAVACH Trusted Contact",
        short_name: "KAVACH",
        description: "Private trusted contact safety dashboard",
        theme_color: "#0f172a",
        background_color: "#0f172a",
        display: "standalone"
      }
    })
  ],
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes("maplibre-gl")) {
            return "maplibre";
          }
          return undefined;
        }
      }
    }
  }
});
