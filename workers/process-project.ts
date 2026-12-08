
import dotenv from "dotenv";
import { Pool } from "pg";
import { createClient } from "@supabase/supabase-js";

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
  try {
    console.log("Checking project processing queue...");

    const result = await pool.query(
      "SELECT * FROM pgmq.read($1, $2, $3)",
      ["project_processing", 300, 1],
    );

    if (result.rows.length === 0) {
      console.log("No pending jobs.");
      return;
    }

    const job = result.rows[0];

    const message =
      typeof job.message === "string"
        ? JSON.parse(job.message)
        : job.message;

    const projectId = message.project_id;

    if (!projectId || message.job_type !== "process_project") {
      throw new Error("Invalid queue message.");
    }

    console.log("Processing project:", projectId);

    // Fetch project information
    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("*")
      .eq("id", projectId)
      .single();

    if (projectError || !project) {
      throw new Error(
        projectError?.message || "Project not found.",
      );
    }

    console.log("Project:", project.name);
    console.log("Storage path:", project.storage_path);

    // Fetch all uploaded files, including pagination
    const allFiles = [];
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

      const actualFiles = (files || []).filter(
        (file) => file.id !== null,
      );

      allFiles.push(...actualFiles);

      if (!files || files.length < limit) {
        break;
      }

      offset += limit;
    }

    if (allFiles.length === 0) {
      throw new Error("Project has no uploaded files.");
    }

    console.log(`Found ${allFiles.length} file(s):`);

    for (const file of allFiles) {
      console.log("-", file.name);
    }

    console.log("Project files retrieved successfully.");

    // Do not acknowledge/delete the queue message yet.
    // We'll acknowledge it only after the complete pipeline succeeds.
  } catch (error) {
    console.error("Project processing failed:", error);
  } finally {
    await pool.end();
  }
}

processProject();
