import { isDue, subscriptions } from "./subscriptions.ts";
import { checkDouyinSubscription } from "./subscriptionService.ts";

let checking = false;
let timer: ReturnType<typeof setInterval> | undefined;

export async function checkDueSubscriptions(): Promise<{ checked: number }> {
  if (checking) return { checked: 0 };
  checking = true;
  let checked = 0;
  try {
    for (const sub of subscriptions.list()) {
      if (sub.platform !== "douyin" || !isDue(sub)) continue;
      checked += 1;
      try {
        await checkDouyinSubscription(sub.id);
      } catch { /* the failure is recorded on subscription.lastError */ }
    }
  } finally {
    checking = false;
  }
  return { checked };
}

export function startScheduler() {
  if (timer) return;
  const kickoff = setTimeout(() => { void checkDueSubscriptions(); }, 20_000);
  kickoff.unref?.();
  timer = setInterval(() => { void checkDueSubscriptions(); }, 60_000);
  timer.unref?.();
}
