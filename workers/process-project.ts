import dotenv from "dotenv";
import { Pool } from "pg";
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

async function processProject() {
  let temporaryDirectory: string | undefined;
  let projectId: string | undefined;
  let processingCompleted = false;

  try {
    console.log("Checking project processing queue...");

    const result = await pool.query("SELECT * FROM pgmq.read($1, $2, $3)", [
      "project_processing",
      900,
      1,
    ]);

    if (result.rows.length === 0) {
      console.log("No pending jobs.");
      return;
    }

    const job = result.rows[0];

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

    // 2. Mark project as processing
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

    // 8. Generate ONE embedding for the consolidated project
    console.log("\nGenerating project embedding...");

    const embedding = await generateProjectEmbedding(projectAnalysis);

    console.log(`Project embedding generated. Dimensions: ${embedding.length}`);

    // 9. Save consolidated analysis and embedding
    console.log("\nSaving project analysis to database...");

    const { data: savedData, error: saveError } = await supabase
      .from("project_data")
      .update({
        parameters: projectAnalysis.parameters,
        design_description: projectAnalysis.design_description,
        embedding: JSON.stringify(embedding),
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

    // Leave the queue message unacknowledged so it can be retried.
    if (projectId && !processingCompleted) {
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

    process.exitCode = 1;
  } finally {
    if (temporaryDirectory) {
      await rm(temporaryDirectory, {
        recursive: true,
        force: true,
      });

      console.log("Temporary files cleaned up.");
    }

    await pool.end();
    processingCompleted = true;
  }
}

processProject();
