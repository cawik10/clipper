export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startChannelMonitorWorker } = await import("@/lib/channel-monitor-worker");
    startChannelMonitorWorker();

    const { startAnalyticsWorker } = await import("@/lib/analytics-worker");
    startAnalyticsWorker();

    const { startClaimMonitorWorker } = await import("@/lib/claim-monitor-worker");
    startClaimMonitorWorker();

    const { reportError } = await import("@/lib/admin-notify");
    const g = globalThis as typeof globalThis & { __adminErrorHooks?: boolean };
    if (!g.__adminErrorHooks) {
      g.__adminErrorHooks = true;
      process.on("unhandledRejection", (reason) => {
        console.error("[unhandledRejection]", reason);
        void reportError("Unhandled rejection", reason);
      });
      process.on("uncaughtExceptionMonitor", (err) => {
        void reportError("Uncaught exception", err);
      });
    }
  }
}