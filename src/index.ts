/**
 * @grovetech/vibe-scan-action — GitHub Action runner.
 *
 * Posbírá soubory podle glob vzoru, pošle je do POST /api/github/scan-from-action
 * s API klíčem v Authorization: Bearer headeru, a nahlásí výsledek jako step
 * outputs / annotations / volitelný PR komentář. Fail-on-severity řídí návratový kód.
 *
 * Build: `npx ncc build src/index.ts -o dist --source-map --minify`
 * Distribuováno samostatným repem `grovetechai/scanner-action`; tento adresář
 * je upstream zdroj v hlavní aplikaci, aby kontrakt s endpointem zůstal
 * v jednom místě (server/github-action-routes.ts).
 */
import * as core from "@actions/core";
import * as github from "@actions/github";
import * as glob from "@actions/glob";
import { promises as fs } from "node:fs";
import { relative } from "node:path";
import {
  SEV_RANK,
  isValidThreshold,
  findingsExceedThreshold,
  type Severity,
} from "./threshold.js";
import { MAX_FILE_BYTES, vyberDoLimitu, type Soubor } from "./soubory.js";
import { rozbalVzory } from "./vzory.js";

interface ScanResponse {
  scanId: string;
  repoFullName: string;
  commitSha: string;
  ref: string | null;
  scannedAt: string;
  durationMs: number;
  filesScanned: number;
  findings: Array<{
    id: string;
    severity: Severity;
    titleCs: string;
    titleEn: string;
    descriptionEn: string;
    evidence?: string[];
  }>;
  severityCounts: Record<Severity, number>;
  riskLevel: "high" | "medium" | "low";
  score: number;
  reportUrl: string;
}

async function collectFiles(patterns: string): Promise<{ files: Soubor[]; skipped: number }> {
  const globber = await glob.create(rozbalVzory(patterns), { followSymbolicLinks: false, matchDirectories: false });
  const nalezene: Soubor[] = [];
  let velke = 0;
  const cwd = process.cwd();
  for await (const file of globber.globGenerator()) {
    let stat;
    try { stat = await fs.stat(file); } catch { continue; }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_FILE_BYTES) { velke++; continue; }
    try { nalezene.push({ path: relative(cwd, file) || file, content: await fs.readFile(file, "utf8") }); } catch { continue; }
  }
  const { files, skipped } = vyberDoLimitu(nalezene);
  return { files, skipped: skipped + velke };
}

async function postPrComment(token: string, body: string) {
  try {
    const ctx = github.context;
    const pr = ctx.payload.pull_request;
    if (!pr) return;
    const octokit = github.getOctokit(token);
    await octokit.rest.issues.createComment({
      owner: ctx.repo.owner,
      repo: ctx.repo.repo,
      issue_number: pr.number,
      body,
    });
  } catch (e) {
    core.warning(`Could not post PR comment: ${(e as Error).message}`);
  }
}

function buildPrComment(r: ScanResponse, skipped: number): string {
  const sev = r.severityCounts;
  const top = r.findings
    .slice()
    .sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity])
    .slice(0, 10);
  const lines: string[] = [];
  lines.push(`## Vibe Code Health Scan`);
  lines.push("");
  lines.push(`**Score:** ${r.score} / 100 · **Risk:** ${r.riskLevel.toUpperCase()} · **Files scanned:** ${r.filesScanned}`);
  lines.push("");
  if (skipped > 0) {
    lines.push(`> ${skipped} more files matched but were not scanned (limit 200 files / 256 KB per run). Narrow \`paths\` to choose which ones matter.`);
    lines.push("");
  }
  lines.push(`| Critical | High | Medium | Low |`);
  lines.push(`| --- | --- | --- | --- |`);
  lines.push(`| ${sev.critical} | ${sev.high} | ${sev.medium} | ${sev.low} |`);
  lines.push("");
  if (top.length > 0) {
    lines.push(`### Top findings`);
    for (const f of top) {
      lines.push(`- **[${f.severity.toUpperCase()}]** ${f.titleEn} — ${f.descriptionEn}`);
    }
    lines.push("");
  }
  lines.push(`[View full report](${r.reportUrl})`);
  return lines.join("\n");
}

async function run(): Promise<void> {
  try {
    const apiKey = core.getInput("api-key", { required: true });
    const rawThreshold = (core.getInput("severity-threshold") || "high").toLowerCase();
    if (!isValidThreshold(rawThreshold)) {
      core.setFailed(`Invalid severity-threshold '${rawThreshold}'. Allowed: critical | high | medium | low | none.`);
      return;
    }
    const threshold = rawThreshold;
    const patterns = core.getInput("paths") || "**/*";
    const baseUrl = (core.getInput("api-base-url") || "https://vibecheckweb.com").replace(/\/$/, "");
    const commentOnPr = (core.getInput("comment-on-pr") || "true") === "true";

    const ctx = github.context;
    const repoFullName = `${ctx.repo.owner}/${ctx.repo.repo}`;
    const commitSha = ctx.sha;
    const ref = ctx.ref;

    core.info(`Collecting files for ${repoFullName} @ ${commitSha.slice(0, 7)}…`);
    const { files, skipped } = await collectFiles(patterns);
    if (files.length === 0) {
      core.warning("No files matched the provided patterns. Skipping scan.");
      return;
    }
    if (skipped > 0) core.warning(`${skipped} matching files were not scanned (limit 200 files / 256 KB per run). Narrow the 'paths' input.`);
    core.info(`Sending ${files.length} files (${files.reduce((s, f) => s + f.content.length, 0)} B) to Vibe Scan…`);

    const response = await fetch(`${baseUrl}/api/github/scan-from-action`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "User-Agent": "scanner-action/1.0",
      },
      body: JSON.stringify({ repoFullName, commitSha, ref, files }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      core.setFailed(`Vibe Scan API returned ${response.status}: ${text.slice(0, 500)}`);
      return;
    }
    const result = (await response.json()) as ScanResponse;

    core.setOutput("score", String(result.score));
    core.setOutput("risk-level", result.riskLevel);
    core.setOutput("critical-count", String(result.severityCounts.critical));
    core.setOutput("high-count", String(result.severityCounts.high));
    core.setOutput("scan-id", result.scanId);
    core.setOutput("report-url", result.reportUrl);

    // Annotations — surface every finding as a GitHub annotation in PR diff view.
    for (const f of result.findings) {
      // Důkaz bývá „cesta: maskovaný klíč“; anotace chce jen cestu, jinak ji GitHub u souboru neukáže.
      const file = f.evidence?.[0]?.split(": ")[0] || undefined;
      const msg = `[${f.severity.toUpperCase()}] ${f.titleEn} — ${f.descriptionEn}`;
      if (f.severity === "critical" || f.severity === "high") core.error(msg, { file });
      else if (f.severity === "medium") core.warning(msg, { file });
      else core.notice(msg, { file });
    }

    if (commentOnPr) {
      const ghToken = core.getInput("github-token") || process.env.GITHUB_TOKEN || "";
      if (ghToken) await postPrComment(ghToken, buildPrComment(result, skipped));
      else core.info("github-token not provided, skipping PR comment.");
    }

    // Job summary (always-visible markdown panel on the run page).
    await core.summary
      .addRaw(buildPrComment(result, skipped))
      .write();

    if (findingsExceedThreshold(result.findings, threshold)) {
      core.setFailed(`Vibe Scan: findings at or above severity '${threshold}' are present.`);
      return;
    }
    core.info(`Vibe Scan completed: score=${result.score}, risk=${result.riskLevel}.`);
  } catch (e) {
    core.setFailed(`Vibe Scan action failed: ${(e as Error).message}`);
  }
}

run();
