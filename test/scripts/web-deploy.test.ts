import {
  AmplifyClient,
  CreateDeploymentCommand,
  GetJobCommand,
  ListJobsCommand,
  StartDeploymentCommand,
  StopJobCommand,
} from "@aws-sdk/client-amplify";
import type { JobStatus } from "@aws-sdk/client-amplify";
import { mockClient } from "aws-sdk-client-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deployWebBundle, JOB_POLL_ATTEMPTS } from "../../scripts/web-deploy";
import type { WebDeployDependencies } from "../../scripts/web-deploy";

const amplifyMock = mockClient(AmplifyClient);
const client = new AmplifyClient({ region: "us-east-1" });

const TARGET = { appId: "d1example2app", branchName: "main" };
const JOB_ID = "7";
// A presigned address is a credential: it must not reach a log or an error.
const UPLOAD_URL = "https://uploads.example.test/archive.zip?X-Amz-Signature=do-not-log";
const ARCHIVE = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);

const summaryOf = (jobId: string, status: JobStatus) => ({
  jobArn: `arn:aws:amplify:us-east-1:123456789012:apps/d1example2app/branches/main/jobs/${jobId}`,
  jobId,
  commitId: "HEAD",
  commitMessage: "",
  commitTime: new Date(0),
  startTime: new Date(0),
  status,
  jobType: "MANUAL" as const,
});

const jobWith = (status: JobStatus) => ({ job: { summary: summaryOf(JOB_ID, status), steps: [] } });

const uploadAnswer = (status: number): Response => new Response(null, { status });

let fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
let wait: ReturnType<typeof vi.fn<(milliseconds: number) => Promise<void>>>;
let deps: WebDeployDependencies;

beforeEach(() => {
  amplifyMock.reset();
  amplifyMock.on(ListJobsCommand).resolves({ jobSummaries: [] });
  amplifyMock.on(CreateDeploymentCommand).resolves({ jobId: JOB_ID, zipUploadUrl: UPLOAD_URL });
  amplifyMock.on(StartDeploymentCommand).resolves({});
  amplifyMock.on(StopJobCommand).resolves({});
  amplifyMock.on(GetJobCommand).resolves(jobWith("SUCCEED"));
  fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(uploadAnswer(200));
  wait = vi.fn<(milliseconds: number) => Promise<void>>().mockResolvedValue(undefined);
  deps = { fetchImpl, wait };
});

describe("deployWebBundle", () => {
  it("creates a deployment, uploads the archive, starts the job, and returns its id", async () => {
    const jobId = await deployWebBundle(client, TARGET, ARCHIVE, deps);

    expect(jobId).toBe(JOB_ID);
    expect(amplifyMock.commandCalls(CreateDeploymentCommand)[0]?.args[0].input).toEqual(TARGET);
    expect(amplifyMock.commandCalls(StartDeploymentCommand)[0]?.args[0].input).toEqual({
      ...TARGET,
      jobId: JOB_ID,
    });
    expect(amplifyMock.commandCalls(GetJobCommand)[0]?.args[0].input).toEqual({
      ...TARGET,
      jobId: JOB_ID,
    });
  });

  it("sends the archive to the upload address as a zip file with PUT", async () => {
    await deployWebBundle(client, TARGET, ARCHIVE, deps);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(UPLOAD_URL);
    expect(init?.method).toBe("PUT");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/zip");
    expect(init?.body).toBe(ARCHIVE);
  });

  it("starts the job only after the upload", async () => {
    const order: string[] = [];
    fetchImpl.mockImplementation(async () => {
      order.push("upload");
      return uploadAnswer(200);
    });
    amplifyMock.on(StartDeploymentCommand).callsFake(async () => {
      order.push("start");
      return {};
    });

    await deployWebBundle(client, TARGET, ARCHIVE, deps);

    expect(order).toEqual(["upload", "start"]);
  });

  it("waits and reads the job again while the job runs", async () => {
    amplifyMock
      .on(GetJobCommand)
      .resolvesOnce(jobWith("PENDING"))
      .resolvesOnce(jobWith("RUNNING"))
      .resolves(jobWith("SUCCEED"));

    await deployWebBundle(client, TARGET, ARCHIVE, deps);

    expect(amplifyMock.commandCalls(GetJobCommand)).toHaveLength(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it.each(["FAILED", "CANCELLED"] as const)("throws when the job ends as %s", async (status) => {
    amplifyMock.on(GetJobCommand).resolves(jobWith(status));

    await expect(deployWebBundle(client, TARGET, ARCHIVE, deps)).rejects.toThrow(
      `Amplify deployment job ${JOB_ID} ended with status ${status}`,
    );
  });

  it("throws when the job does not end inside the poll limit", async () => {
    amplifyMock.on(GetJobCommand).resolves(jobWith("RUNNING"));

    await expect(deployWebBundle(client, TARGET, ARCHIVE, deps)).rejects.toThrow(
      `Amplify deployment job ${JOB_ID} did not end`,
    );
    expect(amplifyMock.commandCalls(GetJobCommand)).toHaveLength(JOB_POLL_ATTEMPTS);
  });

  it("throws when Amplify gives no upload address", async () => {
    amplifyMock.on(CreateDeploymentCommand).resolves({ jobId: JOB_ID });

    await expect(deployWebBundle(client, TARGET, ARCHIVE, deps)).rejects.toThrow(
      "Amplify returned no upload address",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("stops the job and does not start it when the upload fails", async () => {
    fetchImpl.mockResolvedValue(uploadAnswer(403));

    await expect(deployWebBundle(client, TARGET, ARCHIVE, deps)).rejects.toThrow(
      "The upload of the build archive failed with status 403",
    );
    expect(amplifyMock.commandCalls(StartDeploymentCommand)).toHaveLength(0);
    expect(amplifyMock.commandCalls(StopJobCommand)[0]?.args[0].input).toEqual({
      ...TARGET,
      jobId: JOB_ID,
    });
  });

  it("keeps the upload address out of every error message", async () => {
    fetchImpl.mockResolvedValue(uploadAnswer(403));
    const uploadFailure = await deployWebBundle(client, TARGET, ARCHIVE, deps).catch(
      (error: unknown) => error,
    );
    expect(String(uploadFailure)).not.toContain("X-Amz-Signature");

    fetchImpl.mockRejectedValue(new TypeError(`fetch failed for ${UPLOAD_URL}`));
    const networkFailure = await deployWebBundle(client, TARGET, ARCHIVE, deps).catch(
      (error: unknown) => error,
    );
    expect(String(networkFailure)).not.toContain("X-Amz-Signature");
    expect(String(networkFailure)).toContain("The upload of the build archive failed");
  });

  it("stops a job that an earlier run created and did not start, before it creates a new one", async () => {
    // Amplify refuses a new deployment while a job of the branch is pending.
    amplifyMock.on(ListJobsCommand).resolves({
      jobSummaries: [summaryOf("6", "PENDING"), summaryOf("5", "SUCCEED"), summaryOf("4", "FAILED")],
    });
    const order: string[] = [];
    amplifyMock.on(StopJobCommand).callsFake(async (input: { jobId?: string }) => {
      order.push(`stop ${input.jobId}`);
      return {};
    });
    amplifyMock.on(CreateDeploymentCommand).callsFake(async () => {
      order.push("create");
      return { jobId: JOB_ID, zipUploadUrl: UPLOAD_URL };
    });

    await deployWebBundle(client, TARGET, ARCHIVE, deps);

    expect(order).toEqual(["stop 6", "create"]);
    expect(amplifyMock.commandCalls(ListJobsCommand)[0]?.args[0].input).toMatchObject(TARGET);
  });

  it("stops no job when the branch has no unfinished job", async () => {
    amplifyMock.on(ListJobsCommand).resolves({
      jobSummaries: [summaryOf("5", "SUCCEED"), summaryOf("4", "CANCELLED")],
    });

    await deployWebBundle(client, TARGET, ARCHIVE, deps);

    expect(amplifyMock.commandCalls(StopJobCommand)).toHaveLength(0);
  });

  it("reports the upload failure when the job cannot be stopped", async () => {
    fetchImpl.mockResolvedValue(uploadAnswer(500));
    amplifyMock.on(StopJobCommand).rejects(new Error("stop refused"));

    await expect(deployWebBundle(client, TARGET, ARCHIVE, deps)).rejects.toThrow(
      "The upload of the build archive failed with status 500",
    );
  });
});
