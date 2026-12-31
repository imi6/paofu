export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    try {
      const { checkDatabase } = await import("./lib/mysql");
      await checkDatabase();
      const { checkSecurity } = await import("./lib/security-startup");
      await checkSecurity();
    } catch (error) {
      if (process.env.NODE_ENV === "production") {
        console.error("Startup check failed:", error instanceof Error ? error.message : error);
        process.exit(1);
      }
      throw error;
    }
    const { startUsageWorker } = await import("./lib/usage-worker");
    startUsageWorker();
    const { startApiHubSyncWorker } = await import("./lib/apihub-sync-worker");
    startApiHubSyncWorker();
    const { startSupplierSyncWorker } = await import("./lib/supplier-sync-worker");
    startSupplierSyncWorker();
    const { startHotkeySyncWorker } = await import("./lib/hotkey-sync");
    startHotkeySyncWorker();
    const { startG1AutoProvisionWorker } = await import("./lib/g1-auto-provision");
    startG1AutoProvisionWorker();
    const { startApiHubAutoProvisionWorker } = await import("./lib/apihub-auto-provision");
    startApiHubAutoProvisionWorker();
    const { startKangarooAutoProvisionWorker } = await import("./lib/kangaroo-auto-provision");
    startKangarooAutoProvisionWorker();
    const { startSupperAutoProvisionWorker } = await import("./lib/supper-auto-provision");
    startSupperAutoProvisionWorker();
    const { startTmdAutoProvisionWorker } = await import("./lib/tmd-auto-provision");
    startTmdAutoProvisionWorker();
    const { startNonoapiAutoProvisionWorker } = await import("./lib/nonoapi-auto-provision");
    startNonoapiAutoProvisionWorker();
    const { startBykeyAutoProvisionWorker } = await import("./lib/bykey-auto-provision");
    startBykeyAutoProvisionWorker();
    const { startHotkeyAutoProvisionWorker } = await import("./lib/hotkey-auto-provision");
    startHotkeyAutoProvisionWorker();
    const { startOaiAutoProvisionWorker } = await import("./lib/oai-auto-provision");
    startOaiAutoProvisionWorker();
    const { startGateway8088AutoProvisionWorker } = await import("./lib/8088-auto-provision");
    startGateway8088AutoProvisionWorker();
    const { startXlinkAutoProvisionWorker } = await import("./lib/xlink-auto-provision");
    startXlinkAutoProvisionWorker();
    const { startLk999AutoProvisionWorker } = await import("./lib/lk999-auto-provision");
    startLk999AutoProvisionWorker();
    {
      const { flushTelegramNotifications } = await import("./lib/telegram-notifications");
      const runtime = globalThis as typeof globalThis & { paofuTelegramWorker?: NodeJS.Timeout };
      if (runtime.paofuTelegramWorker) return;
      let busy = false;
      runtime.paofuTelegramWorker = setInterval(async () => {
        if (busy) return;
        busy = true;
        try { await flushTelegramNotifications(10); }
        catch { console.warn("Telegram notification delivery deferred"); }
        finally { busy = false; }
      }, 5000);
      runtime.paofuTelegramWorker.unref();
    }
  }
}
