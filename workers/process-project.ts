import dotenv from "dotenv";
import { Pool } from "pg";
import { createClient } from "@supabase/supabase-js";
import { rm } from "node:fs/promises";

import { downloadProjectFiles } from "./lib/download-project-files";
import { extractProjectFiles } from "./lib/extract-project-files";
import { buildProjectAnalysisInput } from "./lib/build-project-analysis-input";
import { analyzeProjectWithGemini } from "./lib/gemini-project-analyzer";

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

    const projectId = message.project_id;

    if (!projectId || message.job_type !== "process_project") {
      throw new Error("Invalid queue message.");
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

    // 2. Fetch all uploaded files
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

    // 3. Download all project files
    const downloaded = await downloadProjectFiles(
      supabase,
      project.storage_path,
      allFiles,
    );

    temporaryDirectory = downloaded.directory;

    console.log("All files downloaded successfully.");

    // 4. Extract and analyse each file
    const extractionResults = await extractProjectFiles(
      downloaded.files,
      downloaded.directory,
    );

    // Build one consolidated input for the entire project.
    const analysisInput = buildProjectAnalysisInput(
      project,
      downloaded.files,
      extractionResults,
    );

    console.log("\nStarting Gemini project analysis...");

    // Analyze all project files together.
    const projectAnalysis = await analyzeProjectWithGemini(analysisInput);

    console.log("\n========== GEMINI PROJECT ANALYSIS ==========");
    console.log(JSON.stringify(projectAnalysis, null, 2));

    // 5. Display consolidated results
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

    console.log("\nProject extraction finished.");

    // We'll pass extractionResults to Gemini in the next stage.
    // Do not delete the queue message yet.
  } catch (error) {
    console.error("Project processing failed:", error);
  } finally {
    if (temporaryDirectory) {
      await rm(temporaryDirectory, {
        recursive: true,
        force: true,
      });

      console.log("Temporary files cleaned up.");
    }

    await pool.end();
  }
}

processProject();
