import dotenv from "dotenv";
import { Pool, type PoolClient } from "pg";
import { createClient } from "@supabase/supabase-js";
import { rm } from "node:fs/promises";

import { downloadProjectFiles } from "./lib/download-project-files";
import { extractProjectFiles } from "./lib/extract-project-files";
import { buildProjectAnalysisInput } from "./lib/build-project-analysis-input";
import { analyzeProjectWithGemini } from "./lib/gemini-project-analyzer";
import { generateProjectEmbedding } from "./lib/embedding";

dotenv.config({ path: ".env.local" });

const databaseUrl = process.env.DATABASE_URL!;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY!;

if (!databaseUrl || !supabaseUrl || !supabaseSecretKey) {
  throw new Error("Missing required environment variables.");
}

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: { rejectUnauthorized: false },
});

const supabase = createClient(supabaseUrl, supabaseSecretKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

const BUCKET = "archiveiq-projects";
const QUEUE_VISIBILITY_SECONDS = 900;
const QUEUE_VISIBILITY_RENEWAL_MS = 5 * 60 * 1000;

async function processProject() {
  let temporaryDirectory: string | undefined;
  let projectId: string | undefined;
  let queueMessageId: number | undefined;
  let deliveryCount = 0;
  let processingCompleted = false;
  let projectLockClient: PoolClient | undefined;
  let projectLockAcquired = false;
  let queueVisibilityTimer: ReturnType<typeof setInterval> | undefined;

  const MAX_ATTEMPTS = 3;

  try {
    console.log("Checking project processing queue...");

    const result = await pool.query("SELECT * FROM pgmq.read($1, $2, $3)", [
      "project_processing",
      QUEUE_VISIBILITY_SECONDS,
      1,
    ]);

    if (result.rows.length === 0) {
      console.log("No pending jobs.");
      return;
    }

    const job = result.rows[0];
    queueMessageId = Number(job.msg_id);
    deliveryCount = Number(job.read_ct);

    if (!Number.isInteger(queueMessageId) || !Number.isInteger(deliveryCount)) {
      throw new Error("Invalid queue message ID or delivery count.");
    }

    console.log(`Delivery attempt: ${deliveryCount}/${MAX_ATTEMPTS}`);

    const message =
      typeof job.message === "string" ? JSON.parse(job.message) : job.message;

    projectId = message.project_id;

    if (
      !projectId ||
      typeof projectId !== "string" ||
      message.job_type !== "process_project"
    ) {
      throw new Error("Invalid queue message.");
    }

    if (!job.msg_id) {
      throw new Error("Queue message ID is missing.");
    }

    // Acquire a PostgreSQL session-level lock for this project.
    projectLockClient = await pool.connect();

    const lockResult = await projectLockClient.query(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
      [projectId],
    );

    projectLockAcquired = lockResult.rows[0]?.locked === true;

    if (!projectLockAcquired) {
      console.log(
        "Another worker is processing this project; leaving the queue message untouched.",
      );
      return;
    }

    queueVisibilityTimer = setInterval(() => {
      void pool
        .query(
          "SELECT * FROM pgmq.set_vt($1::text, $2::bigint, $3::integer)",
          [
            "project_processing",
            job.msg_id,
            QUEUE_VISIBILITY_SECONDS,
          ],
        )
        .then(({ rows }) => {
          if (rows.length === 0) {
            console.error("Queue message visibility could not be renewed.");
          }
        })
        .catch((error) => {
          console.error("Failed to renew queue message visibility:", error);
        });
    }, QUEUE_VISIBILITY_RENEWAL_MS);

    console.log("Processing project:", projectId);

    // 1. Fetch project
    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .single();

    if (projectError || !project) {
      throw new Error(projectError?.message || "Project not found.");
    }

    console.log("Project:", project.name);

    // Skip duplicate jobs for projects already completed.
    if (project.processing_status === "completed") {
      console.log("Project is already completed. Skipping duplicate job.");

      // Prevent the catch block from changing completed to failed
      // if queue acknowledgement itself encounters an error.
      processingCompleted = true;

      const ackResult = await pool.query(
        "SELECT pgmq.delete($1::text, $2::bigint) AS deleted",
        ["project_processing", job.msg_id],
      );

      if (!ackResult.rows[0]?.deleted) {
        throw new Error("Failed to acknowledge duplicate queue message.");
      }

      console.log("Duplicate queue message acknowledged. Skipping project.");

      return;
    }

    // Mark project as processing
    const { error: statusError } = await supabase
      .from("projects")
      .update({ processing_status: "processing" })
      .eq("id", projectId);

    if (statusError) {
      throw new Error(
        `Failed to update project status: ${statusError.message}`,
      );
    }

    // 3. Fetch all uploaded files
    const allFiles: { name: string }[] = [];

    const limit = 100;
    let offset = 0;

    while (true) {
      const { data: files, error: storageError } = await supabase.storage
        .from(BUCKET)
        .list(project.storage_path, {
          limit,
          offset,
        });

      if (storageError) {
        throw new Error(storageError.message);
      }

      const actualFiles = (files || []).filter((file) => file.id !== null);

      allFiles.push(...actualFiles);

      if (!files || files.length < limit) {
        break;
      }

      offset += limit;
    }

    if (allFiles.length === 0) {
      throw new Error("Project has no uploaded files.");
    }

    console.log(`Found ${allFiles.length} file(s).`);

    // 4. Download all project files
    const downloaded = await downloadProjectFiles(
      supabase,
      project.storage_path,
      allFiles,
    );

    temporaryDirectory = downloaded.directory;

    console.log("All files downloaded successfully.");

    // 5. Extract all project files
    const extractionResults = await extractProjectFiles(
      downloaded.files,
      downloaded.directory,
    );

    // 6. Build one consolidated analysis input
    const analysisInput = buildProjectAnalysisInput(
      project,
      downloaded.files,
      extractionResults,
    );

    // 7. Analyze the entire project with Gemini
    console.log("\nStarting Gemini project analysis...");

    const projectAnalysis = await analyzeProjectWithGemini(analysisInput);

    console.log("\n========== GEMINI PROJECT ANALYSIS ==========");
    console.log(JSON.stringify(projectAnalysis, null, 2));

    // 8. Generate embedding from the design description
    console.log("\nGenerating project embedding...");

    const embedding = await generateProjectEmbedding(projectAnalysis);

    if (embedding) {
      console.log(
        `Project embedding generated. Dimensions: ${embedding.length}`,
      );
    } else {
      console.log("No design description. Embedding will be NULL.");
    }

    // 9. Save consolidated analysis and embedding
    console.log("\nSaving project analysis to database...");

    const { data: savedData, error: saveError } = await supabase
      .from("project_data")
      .update({
        parameters: projectAnalysis.parameters,
        design_description: projectAnalysis.design_description,
        embedding: embedding ? JSON.stringify(embedding) : null,
      })
      .eq("project_id", projectId)
      .select("project_id")
      .single();

    if (saveError || !savedData) {
      throw new Error(saveError?.message || "Failed to save project analysis.");
    }

    console.log("Project analysis and embedding saved successfully.");

    // 10. Display extraction summary
    console.log("\n========== EXTRACTION SUMMARY ==========");

    for (const item of extractionResults) {
      console.log({
        file: item.fileName,
        category: item.category,
        status: item.extractionStatus,
        error: item.error,
      });
    }

    const completed = extractionResults.filter(
      (item) => item.extractionStatus === "completed",
    ).length;

    const failed = extractionResults.filter(
      (item) => item.extractionStatus === "failed",
    ).length;

    const unsupported = extractionResults.filter(
      (item) => item.extractionStatus === "unsupported",
    ).length;

    console.log({
      total: extractionResults.length,
      completed,
      failed,
      unsupported,
    });

    // 11. Mark project completed only after persistence succeeds
    const { error: completionError } = await supabase
      .from("projects")
      .update({ processing_status: "completed" })
      .eq("id", projectId);

    if (completionError) {
      throw new Error(
        `Failed to mark project completed: ${completionError.message}`,
      );
    }

    processingCompleted = true;
    console.log("\nProject processing completed successfully.");

    // 12. Acknowledge queue message only after full success
    const ackResult = await pool.query(
      "SELECT pgmq.delete($1::text, $2::bigint) AS deleted",
      ["project_processing", job.msg_id],
    );

    if (!ackResult.rows[0]?.deleted) {
      throw new Error("Failed to acknowledge queue message.");
    }

    console.log("Queue message acknowledged.");
  } catch (error) {
    console.error("\nProject processing failed:", error);

    // Do not treat a queue acknowledgement failure as a project failure.
    if (processingCompleted) {
      console.error(
        "Project processing succeeded. Queue acknowledgement can be retried.",
      );
    } else {
      // Mark the project as failed.
      if (projectId) {
        try {
          const { error: statusError } = await supabase
            .from("projects")
            .update({ processing_status: "failed" })
            .eq("id", projectId);

          if (statusError) {
            console.error(
              "Could not mark project as failed:",
              statusError.message,
            );
          } else {
            console.log("Project marked as failed.");
          }
        } catch (statusError) {
          console.error("Failed to update project status:", statusError);
        }
      }

      // Archive permanently failing messages after the maximum attempts.
      if (queueMessageId && deliveryCount >= MAX_ATTEMPTS) {
        try {
          console.log(
            `Maximum attempts (${MAX_ATTEMPTS}) reached. Archiving message...`,
          );

          const archiveResult = await pool.query(
            "SELECT pgmq.archive($1::text, $2::bigint) AS archived",
            ["project_processing", queueMessageId],
          );

          if (archiveResult.rows[0]?.archived) {
            console.log("Failed message moved to queue archive.");
          } else {
            console.error("Queue message could not be archived.");
          }
        } catch (archiveError) {
          console.error("Failed to archive queue message:", archiveError);
        }
      } else {
        console.log(
          `Message will be available for retry after its visibility timeout.`,
        );
      }
    }
  } finally {
    if (queueVisibilityTimer) {
      clearInterval(queueVisibilityTimer);
    }

    if (projectLockClient) {
      try {
        if (projectLockAcquired && projectId) {
          await projectLockClient.query(
            "SELECT pg_advisory_unlock(hashtextextended($1, 0))",
            [projectId],
          );

          console.log("Project processing lock released.");
        }
      } finally {
        projectLockClient.release();
      }
    }

    if (temporaryDirectory) {
      await rm(temporaryDirectory, {
        recursive: true,
        force: true,
      });

      console.log("Temporary files cleaned up.");
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let isShuttingDown = false;

process.on("SIGINT", () => {
  console.log("\nShutdown requested (SIGINT)...");
  isShuttingDown = true;
});

process.on("SIGTERM", () => {
  console.log("\nShutdown requested (SIGTERM)...");
  isShuttingDown = true;
});

async function runWorker() {
  console.log("====================================");
  console.log("ArchiveIQ Project Worker Started");
  console.log("Queue: project_processing");
  console.log("Polling interval: 5 seconds");
  console.log("Press Ctrl+C to stop.");
  console.log("====================================\n");

  try {
    while (!isShuttingDown) {
      try {
        await processProject();
      } catch (error) {
        console.error("Unexpected worker error:", error);
      }

      if (!isShuttingDown) {
        await sleep(5000);
      }
    }
  } finally {
    console.log("\nClosing database connections...");

    await pool.end();

    console.log("ArchiveIQ worker stopped.");
  }
}

runWorker().catch((error) => {
  console.error("Worker startup failed:", error);
  process.exitCode = 1;
});
