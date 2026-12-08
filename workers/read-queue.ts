
import dotenv from "dotenv";
import { Pool } from "pg";

dotenv.config({ path: ".env.local" });

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is missing from .env.local");
}

const pool = new Pool({
  connectionString: databaseUrl,
  ssl: { rejectUnauthorized: false },
});

async function readQueue() {
  try {
    console.log("Connecting to Supabase...");

    const result = await pool.query(
      "SELECT * FROM pgmq.read($1, $2, $3)",
      ["project_processing", 60, 1],
    );

    if (result.rows.length === 0) {
      console.log("No pending jobs in the queue.");
      return;
    }

    const job = result.rows[0];

    console.log("Project job received:");
    console.log("Message ID:", job.msg_id);
    console.log("Message:", job.message);
    console.log("Read count:", job.read_ct);
    
    // Do not delete the message yet.
    // We'll acknowledge it only after successful processing.
  } catch (error) {
    console.error("Queue reader failed:", error);
  } finally {
    await pool.end();
  }
}

readQueue();
