export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getSiteSettings } = await import("./lib/db");
    getSiteSettings();
    if (process.env.TELEGRAM_NOTIFY_TOKEN && process.env.NEXT_PHASE !== "phase-production-build") {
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
