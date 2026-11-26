import "server-only";
import { env } from "./env";

/**
 * Tells the outside watchdog (HEARTBEAT_URL, a Healthchecks.io-style ping address) how the daily cron is doing.
 * The watchdog raises the alarm when no "success" arrives, which is the only way to notice a cron that never ran.
 * Sends nothing but the request itself, and a failed ping never fails the run.
 */
export async function heartbeat(signal: "start" | "success" | "fail") {
  const url = env.heartbeatUrl();
  if (!url) return;
  try {
    await fetch(signal === "success" ? url : `${url}/${signal}`, { signal: AbortSignal.timeout(5000) });
  } catch {
    // The address is a secret, so it stays out of the log.
    console.warn(`heartbeat ${signal} ping failed`);
  }
}
