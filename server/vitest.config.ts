import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", include: ["test/**/*.test.ts"], setupFiles: ["test/setup-offline.ts"], env: { TZ: "Europe/Berlin", ORBIT_DISABLE_JOBS: "1" } } });
