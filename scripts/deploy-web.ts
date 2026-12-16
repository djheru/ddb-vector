/**
 * Deploys the built web application to the Amplify Hosting branch of a stage.
 * The Amplify app has no repository connection, so this upload is the only
 * way that a build reaches the site.
 *
 * Usage:
 *   npm --prefix web run build      (with the VITE_ values of the stage)
 *   python3 -c "import shutil; shutil.make_archive('web/dist', 'zip', 'web/dist')"
 *   AMPLIFY_APP_ID=... npx tsx scripts/deploy-web.ts web/dist.zip
 *
 * The files must be at the top level of the archive. The caller needs
 * amplify:ListJobs, CreateDeployment, StartDeployment, GetJob, and StopJob on
 * the branch. The pipeline has them for the app of its own stage.
 */
import { AmplifyClient } from "@aws-sdk/client-amplify";
import { readFile } from "node:fs/promises";
import { WEB_BRANCH_NAME } from "../lib/stage-config";
import { deployWebBundle } from "./web-deploy";

const FAILURE_STATUS = 1;
const ARCHIVE_ARGUMENT_INDEX = 2;

const appId = process.env.AMPLIFY_APP_ID;
const archivePath = process.argv[ARCHIVE_ARGUMENT_INDEX];
if (!appId || !archivePath) {
  console.error("Set AMPLIFY_APP_ID and give the path of the zip archive of the build");
  process.exit(FAILURE_STATUS);
}

try {
  const archive = await readFile(archivePath);
  const jobId = await deployWebBundle(
    new AmplifyClient({}),
    { appId, branchName: WEB_BRANCH_NAME },
    archive,
  );
  console.log(`Deployed ${archivePath} (${archive.byteLength} bytes) as Amplify job ${jobId}`);
} catch (error) {
  // The message only. deployWebBundle keeps the upload address out of it.
  console.error(error instanceof Error ? error.message : "The deployment failed");
  process.exit(FAILURE_STATUS);
}
