import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "^/api/synthesis(?:[/?]|$)": "http://127.0.0.1:3001",
      "^/api/(?:fund-flow|comparison|sectors)(?:[?]|$)": "http://127.0.0.1:3001",
      "^/api/klines(?:[?]|$)": "http://127.0.0.1:3001",
      "^/api/quote(?:[?]|$)": "http://127.0.0.1:3001",
      "^/api/announcements(?:[?]|$)": "http://127.0.0.1:3001",
      "^/api/hotspots(?:[?]|$)": "http://127.0.0.1:3001",
    },
  },
});
