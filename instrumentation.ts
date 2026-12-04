export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getSiteSettings } = await import("./lib/db");
    getSiteSettings();
  }
}
