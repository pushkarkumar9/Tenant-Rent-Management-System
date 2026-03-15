import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/Tenant-Rent-Management-System/",
  plugins: [react()],
});
