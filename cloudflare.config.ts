import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "bmf-kurse",
    entrypoint: "./src/index.js",
    compatibilityDate: "2026-12-03",
    domains: ["kurse.thiemo.dev"],
    workersDev: false,
    previewUrls: false,
    env: {
      PER_IP: bindings.rateLimit({ namespaceId: "124839101", simple: { limit: 3, period: 60 } }),
      PER_LOCATION: bindings.rateLimit({ namespaceId: "124839102", simple: { limit: 30, period: 60 } }),
    },
    observability: {
      enabled: true,
      logs: { enabled: true, invocationLogs: false },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
