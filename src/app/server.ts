import { realpathSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { App } from "octokit";
import type { RepoRef } from "../core/types.ts";
import { OctokitAdapter } from "../github/octokit-adapter.ts";
import type { GitHubPort } from "../github/port.ts";
import { type ActionConfig, asRecord } from "./events.ts";
import { handleWebhookEvent, verifyWebhookSignature } from "./webhook.ts";

const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;
const DEFAULT_PORT = 3000;

export interface ServerEnv {
  appId: string;
  privateKey: string;
  webhookSecret: string;
  port: number;
}

export interface WebhookServerOptions {
  webhookSecret: string;
  getGithubPort: (installationId: number, repo: RepoRef) => Promise<GitHubPort>;
  minPrs?: number;
  maxRows?: number;
  command?: string;
  maxBodyBytes?: number;
}

export function loadServerEnv(env: Record<string, string | undefined> = process.env): ServerEnv {
  const appId = (env.GITHUB_APP_ID ?? "").trim();
  const privateKey = (env.GITHUB_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  const webhookSecret = (env.GITHUB_WEBHOOK_SECRET ?? "").trim();
  if (!appId || !privateKey || !webhookSecret) {
    throw new Error("Missing required GITHUB_APP_ID, GITHUB_PRIVATE_KEY, or GITHUB_WEBHOOK_SECRET");
  }
  const rawPort = (env.PORT ?? "").trim();
  const port = rawPort === "" ? DEFAULT_PORT : Number.parseInt(rawPort, 10);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: "${rawPort}"`);
  }
  return { appId, privateKey, webhookSecret, port };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  let tooLarge = false;

  for await (const chunk of req) {
    if (tooLarge) continue;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(buf);
  }
  return tooLarge ? null : Buffer.concat(chunks);
}

function extractWebhookTarget(payload: unknown): { installationId: number; repo: RepoRef } | null {
  const data = asRecord(payload);
  const installation = asRecord(data?.installation);
  const repository = asRecord(data?.repository);
  const owner = asRecord(repository?.owner);
  const installationId = installation?.id;
  const repoOwner = owner?.login;
  const repoName = repository?.name;
  if (
    typeof installationId !== "number" ||
    !Number.isSafeInteger(installationId) ||
    installationId < 1 ||
    typeof repoOwner !== "string" ||
    !repoOwner ||
    typeof repoName !== "string" ||
    !repoName
  ) {
    return null;
  }
  return { installationId, repo: { owner: repoOwner, repo: repoName } };
}

export function createWebhookServer(opts: WebhookServerOptions): Server {
  const maxBodyBytes = opts.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  return createServer(async (req, res) => {
    const url = req.url ?? "";
    const method = req.method ?? "GET";

    if (url === "/healthz" && method === "GET") {
      sendJson(res, 200, { status: "ok" });
      return;
    }

    if (url !== "/webhook") {
      sendJson(res, 404, { error: "not found" });
      return;
    }
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return;
    }

    const rawBody = await readRawBody(req, maxBodyBytes);
    if (rawBody === null) {
      sendJson(res, 413, { error: "payload too large" });
      return;
    }

    const sigHeader = req.headers["x-hub-signature-256"];
    const sig = typeof sigHeader === "string" ? sigHeader : undefined;
    if (!verifyWebhookSignature(rawBody, sig, opts.webhookSecret)) {
      sendJson(res, 401, { error: "invalid signature" });
      return;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      sendJson(res, 400, { error: "invalid json" });
      return;
    }

    const eventHeader = req.headers["x-github-event"];
    const eventName = typeof eventHeader === "string" ? eventHeader : "";
    const target = extractWebhookTarget(payload);
    if (!target) {
      sendJson(res, 202, { status: "ignored" });
      return;
    }

    const config: ActionConfig = {
      token: "",
      repo: target.repo,
      minPrs: opts.minPrs ?? 2,
      maxRows: opts.maxRows ?? 30,
      command: opts.command ?? "/pr-matrix",
      issueNumberOverride: null,
    };

    try {
      const port = await opts.getGithubPort(target.installationId, target.repo);
      const summary = await handleWebhookEvent(eventName, payload, config, port);
      if (!summary) {
        sendJson(res, 202, { status: "ignored" });
        return;
      }
      sendJson(res, 200, summary);
    } catch (err) {
      console.error("webhook handler error:", err instanceof Error ? err.message : String(err));
      sendJson(res, 500, { error: "internal error" });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const env = loadServerEnv();
  const app = new App({ appId: env.appId, privateKey: env.privateKey });
  const server = createWebhookServer({
    webhookSecret: env.webhookSecret,
    getGithubPort: async (installationId, repo) => {
      const octokit = await app.getInstallationOctokit(installationId);
      return new OctokitAdapter(octokit, repo);
    },
  });
  server.listen(env.port, () => {
    console.log(`pr-matrix webhook server listening on :${env.port}`);
  });
}
