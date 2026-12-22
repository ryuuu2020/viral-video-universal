import type { JobProgress } from "../shared/types.ts";

type StoredJob = Omit<JobProgress, "stalled">;
const jobs = new Map<string, StoredJob>();

export function startJob(id: string, stage: JobProgress["stage"], totalSeconds = 0, message = "任务进行中"): StoredJob {
  const now = new Date().toISOString();
  const job: StoredJob = {
    active: true, stage, startedAt: now, updatedAt: now, lastProgressAt: now,
    completedSeconds: 0, totalSeconds, message,
  };
  jobs.set(id, job);
  return job;
}

export function updateJob(id: string, patch: Partial<StoredJob>, progressEvent = false) {
  const current = jobs.get(id);
  if (!current) return;
  const now = new Date().toISOString();
  const next = { ...current, ...patch, updatedAt: now };
  if (progressEvent) next.lastProgressAt = now;
  if (typeof next.completedSeconds === "number" && next.totalSeconds > 0) {
    next.progress = Math.min(1, next.completedSeconds / next.totalSeconds);
    if (next.completedSeconds > 0) {
      const elapsed = (Date.now() - Date.parse(current.startedAt)) / 1000;
      next.etaSeconds = Math.max(0, Math.round((elapsed / next.completedSeconds) * (next.totalSeconds - next.completedSeconds)));
    }
  }
  jobs.set(id, next);
}

export function completeJob(id: string, message = "已完成") {
  const current = jobs.get(id);
  if (!current) return;
  jobs.set(id, { ...current, active: false, message, progress: 1, etaSeconds: 0, updatedAt: new Date().toISOString() });
}

export function failJob(id: string, error: string) {
  const current = jobs.get(id);
  if (!current) return;
  jobs.set(id, { ...current, active: false, error, message: error, updatedAt: new Date().toISOString() });
}

export function getJob(id: string): JobProgress | null {
  const job = jobs.get(id);
  if (!job) return null;
  const stalled = job.active && job.stage === "transcribe" && Date.now() - Date.parse(job.lastProgressAt) > 120_000;
  return { ...job, stalled };
}

setInterval(() => {
  for (const [id, job] of jobs) if (job.active) updateJob(id, {});
}, 5000).unref();
