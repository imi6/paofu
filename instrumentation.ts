export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { checkDatabase } = await import("./lib/mysql");
    await checkDatabase();
    const { checkSecurity } = await import("./lib/security-startup");
    await checkSecurity();
    const { startUsageWorker } = await import("./lib/usage-worker");
    startUsageWorker();
    if (process.env.TELEGRAM_NOTIFY_TOKEN) {
      const { notificationsConfigured, flushTelegramNotifications } = await import("./lib/telegram-notifications");
      const runtime = globalThis as typeof globalThis & { paofuTelegramWorker?: NodeJS.Timeout };
      if (!notificationsConfigured() || runtime.paofuTelegramWorker) return;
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
