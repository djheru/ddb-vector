import { setTimeout as delay } from "node:timers/promises";
import {
  CreateDeploymentCommand,
  GetJobCommand,
  ListJobsCommand,
  StartDeploymentCommand,
  StopJobCommand,
} from "@aws-sdk/client-amplify";
import type { AmplifyClient, JobStatus } from "@aws-sdk/client-amplify";

/** The Amplify Hosting branch that receives the build. */
export interface WebDeployTarget {
  appId: string;
  branchName: string;
}

export interface WebDeployDependencies {
  fetchImpl?: typeof fetch;
  wait?: (milliseconds: number) => Promise<void>;
}

// A deployment of this site takes less than one minute. The limit is
// 120 reads, 5 seconds apart (10 minutes).
export const JOB_POLL_ATTEMPTS = 120;
const JOB_POLL_INTERVAL_MS = 5_000;

// The newest jobs of the branch. A job that was created and never started is
// among them: Amplify refuses a new deployment until that job ends.
const RECENT_JOBS_LIMIT = 10;
const NOT_STARTED: readonly JobStatus[] = ["CREATED", "PENDING"];
const ENDED_WITH_SUCCESS: JobStatus = "SUCCEED";
const ENDED_WITHOUT_SUCCESS: readonly JobStatus[] = ["FAILED", "CANCELLING", "CANCELLED"];

/**
 * Sends the archive to the upload address. The address is presigned, so it is
 * a credential: no error from here contains it. A network error of `fetch` can
 * name the address in its message, so that message is not passed on.
 */
const uploadArchive = async (
  uploadUrl: string,
  archive: Uint8Array,
  fetchImpl: typeof fetch,
): Promise<void> => {
  let status: number;
  try {
    const answer = await fetchImpl(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/zip" },
      body: archive,
    });
    if (answer.ok) return;
    status = answer.status;
  } catch {
    throw new Error("The upload of the build archive failed: no answer from the upload address");
  }
  throw new Error(`The upload of the build archive failed with status ${status}`);
};

/**
 * Stops the jobs that an earlier run created and did not start (a build that
 * stopped between the two calls). Amplify answers CreateDeployment with "The
 * last job was not finished" while such a job exists.
 */
const stopUnstartedJobs = async (client: AmplifyClient, target: WebDeployTarget): Promise<void> => {
  const { jobSummaries = [] } = await client.send(
    new ListJobsCommand({ ...target, maxResults: RECENT_JOBS_LIMIT }),
  );
  const unstarted = jobSummaries.filter(
    (summary) => summary.status && NOT_STARTED.includes(summary.status),
  );
  await Promise.all(
    unstarted.map((summary) => client.send(new StopJobCommand({ ...target, jobId: summary.jobId }))),
  );
};

/**
 * Deploys a zip archive of the built site to an Amplify Hosting branch that
 * has no repository connection: create a deployment, upload the archive, start
 * the job, and wait until the job ends. Returns the job id.
 *
 * The files must be at the top level of the archive (`index.html`, not
 * `dist/index.html`).
 */
export const deployWebBundle = async (
  client: AmplifyClient,
  target: WebDeployTarget,
  archive: Uint8Array,
  dependencies: WebDeployDependencies = {},
): Promise<string> => {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const wait = dependencies.wait ?? ((milliseconds: number) => delay(milliseconds));

  await stopUnstartedJobs(client, target);
  const deployment = await client.send(new CreateDeploymentCommand(target));
  const { jobId, zipUploadUrl } = deployment;
  if (!jobId || !zipUploadUrl) {
    throw new Error("Amplify returned no upload address for the deployment");
  }
  const job = { ...target, jobId };

  try {
    await uploadArchive(zipUploadUrl, archive, fetchImpl);
    await client.send(new StartDeploymentCommand(job));
  } catch (error) {
    // No unstarted job stays behind on the branch. Best effort: the first
    // error is the one that the caller needs.
    await client.send(new StopJobCommand(job)).catch(() => undefined);
    throw error;
  }

  for (let attempt = 1; attempt <= JOB_POLL_ATTEMPTS; attempt += 1) {
    const output = await client.send(new GetJobCommand(job));
    const status = output.job?.summary?.status;
    if (status === ENDED_WITH_SUCCESS) return jobId;
    if (status && ENDED_WITHOUT_SUCCESS.includes(status)) {
      throw new Error(`Amplify deployment job ${jobId} ended with status ${status}`);
    }
    if (attempt < JOB_POLL_ATTEMPTS) await wait(JOB_POLL_INTERVAL_MS);
  }
  const seconds = (JOB_POLL_ATTEMPTS * JOB_POLL_INTERVAL_MS) / 1000;
  throw new Error(`Amplify deployment job ${jobId} did not end in ${seconds} seconds`);
};
