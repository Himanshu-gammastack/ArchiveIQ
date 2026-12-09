
"use client";

import { useState } from "react";
import { UserPlus, Loader2, CheckCircle2, AlertCircle } from "lucide-react";

export default function CreateArchitectForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");

  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setLoading(true);
    setSuccess("");
    setError("");

    try {
      const response = await fetch("/api/admin/architects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name,
          email,
          username,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to invite architect.");
      }

      setSuccess(`Invitation sent successfully to ${email}.`);

      setName("");
      setEmail("");
      setUsername("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mt-8 flex justify-center">

      <div className="max-w-3xl min-w-2xl rounded-xl border border-(--border) bg-(--surface) p-6">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-red-500/10 text-red-500">
            <UserPlus size={20} />
          </div>

          <div>
            <h4 className="font-semibold">Invite New Architect</h4>
            <p className="text-xs text-(--muted-text)">
              An invitation email will be sent to the architect.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="mb-2 block text-sm font-medium">
              Full Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Rahul Sharma"
              required
              minLength={2}
              maxLength={100}
              className="w-full rounded-lg border border-(--border) bg-(--app-bg) px-4 py-3 text-sm outline-none transition focus:border-red-500"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium">
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="rahul@example.com"
              required
              className="w-full rounded-lg border border-(--border) bg-(--app-bg) px-4 py-3 text-sm outline-none transition focus:border-red-500"
            />
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium">
              Username
            </label>
            <input
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="rahul_sharma"
              required
              minLength={3}
              maxLength={30}
              pattern="[a-zA-Z0-9_]+"
              title="Use only letters, numbers, and underscores."
              className="w-full rounded-lg border border-(--border) bg-(--app-bg) px-4 py-3 text-sm outline-none transition focus:border-red-500"
            />
            <p className="mt-1 text-xs text-(--muted-text)">
              Letters, numbers, and underscores only.
            </p>
          </div>

          {success && (
            <div className="flex items-start gap-2 rounded-lg border border-green-500/20 bg-green-500/10 p-3 text-sm text-green-500">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
              {success}
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
              <AlertCircle size={18} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {loading ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                Sending Invitation...
              </>
            ) : (
              <>
                <UserPlus size={17} />
                Send Invitation
              </>
            )}
          </button>
        </form>
      </div>
    </section>
  );
}
