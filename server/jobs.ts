import crypto from 'node:crypto';
import {
  loadStore,
  mutateStore,
  type JobStatus,
  type ProductionJob,
} from './store';

const activeControllers = new Map<string, AbortController>();

export function createJob(params: {
  type: ProductionJob['type'];
  projectId?: string;
  episodeNumber?: number;
  sceneNumber?: number;
  actor: string;
  totalSteps: number;
  label: string;
  status?: JobStatus;
}): ProductionJob {
  const now = new Date().toISOString();
  const job: ProductionJob = {
    id: `job_${crypto.randomUUID()}`,
    type: params.type,
    projectId: params.projectId,
    episodeNumber: params.episodeNumber,
    sceneNumber: params.sceneNumber,
    actor: params.actor,
    status: params.status || 'queued',
    progress: {
      completedSteps: 0,
      totalSteps: Math.max(1, params.totalSteps),
      label: params.label,
    },
    retryable: false,
    cancelRequested: false,
    createdAt: now,
    updatedAt: now,
  };
  mutateStore((store) => {
    store.jobs.push(job);
  });
  return job;
}

export function getJobById(jobId: string): ProductionJob | undefined {
  const store = loadStore();
  return store.jobs.find((j) => j.id === jobId);
}

export function listJobs(filter?: { projectId?: string; status?: JobStatus; limit?: number }): ProductionJob[] {
  const store = loadStore();
  let items = [...store.jobs].reverse();
  if (filter?.projectId) {
    items = items.filter((j) => j.projectId === filter.projectId);
  }
  if (filter?.status) {
    items = items.filter((j) => j.status === filter.status);
  }
  return items.slice(0, filter?.limit || 50);
}

export function updateJob(jobId: string, updater: (job: ProductionJob) => void): ProductionJob | undefined {
  return mutateStore((store) => {
    const job = store.jobs.find((j) => j.id === jobId);
    if (!job) return undefined;
    updater(job);
    job.updatedAt = new Date().toISOString();
    return structuredClone(job);
  });
}

export function cancelJob(jobId: string): {
  found: boolean;
  cancelled: boolean;
  job?: ProductionJob;
  message: string;
} {
  const existing = getJobById(jobId);
  if (!existing) {
    return { found: false, cancelled: false, message: 'Job not found.' };
  }
  if (
    existing.status === 'completed' ||
    existing.status === 'failed' ||
    existing.status === 'cancelled' ||
    existing.status === 'unavailable'
  ) {
    return {
      found: true,
      cancelled: false,
      job: existing,
      message: `Job is already in terminal state "${existing.status}" and cannot be cancelled.`,
    };
  }
  const controller = activeControllers.get(jobId);
  if (controller) {
    controller.abort();
  }
  const updated = updateJob(jobId, (job) => {
    job.cancelRequested = true;
    job.status = 'cancelled';
    job.completedAt = new Date().toISOString();
    job.retryable = true;
    job.progress.label = 'Cancelled by request';
  });
  return {
    found: true,
    cancelled: true,
    job: updated,
    message: 'Job cancelled.',
  };
}

export function runJobAsync<T>(
  jobId: string,
  runner: (ctx: {
    signal: AbortSignal;
    setProgress: (completedSteps: number, label: string) => void;
    isCancelled: () => boolean;
  }) => Promise<T>
): void {
  const controller = new AbortController();
  activeControllers.set(jobId, controller);

  setImmediate(async () => {
    const started = updateJob(jobId, (job) => {
      if (job.cancelRequested) return;
      job.status = 'running';
      job.startedAt = new Date().toISOString();
      job.progress.label = 'Processing…';
    });

    if (!started || started.cancelRequested) {
      activeControllers.delete(jobId);
      return;
    }

    try {
      const result = await runner({
        signal: controller.signal,
        setProgress: (completedSteps, label) => {
          updateJob(jobId, (job) => {
            if (job.cancelRequested) return;
            job.progress.completedSteps = Math.min(completedSteps, job.progress.totalSteps);
            job.progress.label = label;
          });
        },
        isCancelled: () => controller.signal.aborted || Boolean(getJobById(jobId)?.cancelRequested),
      });

      if (controller.signal.aborted || getJobById(jobId)?.cancelRequested) {
        updateJob(jobId, (job) => {
          job.status = 'cancelled';
          job.completedAt = new Date().toISOString();
          job.retryable = true;
          job.progress.label = 'Cancelled by request';
        });
      } else {
        updateJob(jobId, (job) => {
          job.status = 'completed';
          job.completedAt = new Date().toISOString();
          job.progress.completedSteps = job.progress.totalSteps;
          job.progress.label = 'Completed';
          job.result = result;
        });
      }
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        updateJob(jobId, (job) => {
          job.status = 'cancelled';
          job.completedAt = new Date().toISOString();
          job.retryable = true;
          job.progress.label = 'Cancelled by request';
        });
      } else {
        updateJob(jobId, (job) => {
          job.status = 'failed';
          job.completedAt = new Date().toISOString();
          job.retryable = Boolean(err?.retryable);
          job.error = {
            code: err?.code || 'JOB_ERROR',
            message: err?.message || 'Production job failed.',
            retryable: Boolean(err?.retryable),
          };
          job.progress.label = `Failed: ${err?.message || 'Unknown error'}`;
        });
      }
    } finally {
      activeControllers.delete(jobId);
    }
  });
}
