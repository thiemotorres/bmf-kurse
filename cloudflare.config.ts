import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "bmf-kurse",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-03",
    domains: ["kurse.thiemo.dev"],
    workersDev: false,
    previewUrls: false,
    env: {
      PER_IP: bindings.rateLimit({ namespace: "124839101", simple: { limit: 3, period: 60 } }),
      RATES: bindings.kv({ id: "a7e00aad85c343e8a81c3ed7a662f01d" }),
    },
    // UTC: hourly in the first week, when the BMF publishes the previous month; daily afterwards.
    triggers: [
      triggers.scheduled({ schedule: "0 * 1-7 * *" }),
      triggers.scheduled({ schedule: "0 5 8-31 * *" }),
    ],
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
