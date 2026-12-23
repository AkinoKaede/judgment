import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "judgment",
    entrypoint: "./src/worker/index.ts",
    compatibilityDate: "2026-12-17",
    env: {
      DB: bindings.d1({
        name: "judgment",
        id:
          mode === "development"
            ? "00000000-0000-4000-8000-000000000178"
            : process.env.D1_DATABASE_ID,
      }),
      ADMIN_IDS: bindings.secret(),
      ...(mode === "development" ? {} : { AI: bindings.ai() }),
      BOT_TOKEN: bindings.secret(),
      WEBHOOK_SECRET: bindings.secret(),
      PUBLIC_ORIGIN: bindings.secret(),
      TURNSTILE_SITE_KEY: bindings.secret(),
      TURNSTILE_SECRET: bindings.secret(),
    },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })],
    observability: {
      enabled: true,
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
}));
