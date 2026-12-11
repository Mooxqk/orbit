import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", include: ["test/**/*.test.ts"], env: { TZ: "Europe/Berlin", ORBIT_DISABLE_JOBS: "1" } } });
