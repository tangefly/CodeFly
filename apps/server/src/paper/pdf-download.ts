import { randomUUID } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { isIP } from "node:net";
import { BLOCKED_HOSTNAMES, bareHost, isBlockedAddress } from "../net/address.js";

const DOWNLOAD_MAX_REDIRECTS = 5;
const USER_AGENT = "CodeFly/0.1 (local paper assistant)";

export class PdfDownloadError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "PdfDownloadError";
    this.code = code;
  }
}

export type PdfHostResolver = (host: string) => Promise<string[]>;

export interface PdfDownloadOptions {
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  resolveHost?: PdfHostResolver;
  userAgent?: string;
}

async function defaultResolveHost(host: string): Promise<string[]> {
  const records = await dnsLookup(host, { all: true });
  return records.map((record) => record.address);
}

async function assertPublicHost(
  url: URL,
  resolveHost: PdfHostResolver,
): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_BLOCKED",
      `拒绝下载非 http(s) 链接：${url.toString()}`,
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_BLOCKED",
      "拒绝下载包含账号密码的链接。",
    );
  }
  const host = bareHost(url.hostname).toLowerCase();
  if (host === "") {
    throw new PdfDownloadError("PDF_DOWNLOAD_BLOCKED", "下载链接缺少主机名。");
  }
  if (BLOCKED_HOSTNAMES.test(host)) {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_BLOCKED",
      `拒绝访问内网域名：${host}`,
    );
  }
  if (isIP(host) !== 0) {
    if (isBlockedAddress(host)) {
      throw new PdfDownloadError(
        "PDF_DOWNLOAD_BLOCKED",
        `拒绝访问内网地址：${host}`,
      );
    }
    return;
  }
  let addresses: string[];
  try {
    addresses = await resolveHost(host);
  } catch (error) {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_FAILED",
      `无法解析下载域名 ${host}：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (addresses.length === 0) {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_FAILED",
      `无法解析下载域名：${host}`,
    );
  }
  const blocked = addresses.find((address) => isBlockedAddress(address));
  if (blocked !== undefined) {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_BLOCKED",
      `拒绝访问内网地址：${blocked}`,
    );
  }
}

async function readCapped(
  response: Response,
  limit: number,
  onProgress: () => void,
): Promise<{ buffer: Buffer; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    return { buffer: Buffer.alloc(0), truncated: false };
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    onProgress();
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    const chunk = Buffer.from(value);
    if (total + chunk.length > limit) {
      chunks.push(chunk.subarray(0, limit - total));
      total = limit;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  return { buffer: Buffer.concat(chunks, total), truncated };
}

/**
 * Downloads an open-access PDF from a public host into `targetPath`.
 * Redirect hops and DNS answers are checked against private address ranges,
 * the body is size-capped and the response must carry the PDF magic bytes.
 */
export async function downloadPdfFromUrl(
  urlInput: string,
  targetPath: string,
  options: PdfDownloadOptions,
): Promise<string> {
  let start: URL;
  try {
    start = new URL(urlInput);
  } catch {
    throw new PdfDownloadError(
      "PDF_DOWNLOAD_FAILED",
      `无效的 PDF 链接：${urlInput}`,
    );
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolveHost = options.resolveHost ?? defaultResolveHost;
  const userAgent = options.userAgent ?? USER_AGENT;

  await mkdir(path.dirname(targetPath), { recursive: true });
  let current = start;

  for (let hop = 0; hop <= DOWNLOAD_MAX_REDIRECTS; hop += 1) {
    if (options.signal?.aborted) {
      throw new PdfDownloadError("PDF_DOWNLOAD_ABORTED", "PDF 下载已取消。");
    }
    await assertPublicHost(current, resolveHost);

    const controller = new AbortController();
    let stalled = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const armIdleTimer = (): void => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        stalled = true;
        controller.abort();
      }, options.timeoutMs);
      idleTimer.unref?.();
    };
    const onAbort = (): void => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    armIdleTimer();

    try {
      let response: Response;
      try {
        response = await fetchImpl(current, {
          method: "GET",
          redirect: "manual",
          headers: {
            "user-agent": userAgent,
            accept: "application/pdf,application/octet-stream;q=0.8,*/*;q=0.5",
          },
          signal: controller.signal,
        });
      } catch (error) {
        if (options.signal?.aborted) {
          throw new PdfDownloadError(
            "PDF_DOWNLOAD_ABORTED",
            "PDF 下载已取消。",
          );
        }
        if (stalled) {
          throw new PdfDownloadError(
            "PDF_DOWNLOAD_TIMEOUT",
            `PDF 下载超时：${Math.max(1, Math.round(options.timeoutMs / 1000))} 秒内没有收到新数据。`,
          );
        }
        throw new PdfDownloadError(
          "PDF_DOWNLOAD_FAILED",
          `下载 PDF 失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (location === null) {
          throw new PdfDownloadError(
            "PDF_DOWNLOAD_FAILED",
            "PDF 重定向缺少 Location 头。",
          );
        }
        current = new URL(location, current);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new PdfDownloadError(
          "PDF_DOWNLOAD_FAILED",
          `下载 PDF 失败（HTTP ${response.status}）。该论文可能不是开放获取，或链接需要登录。`,
        );
      }

      const declaredLength = Number(response.headers.get("content-length"));
      if (
        Number.isFinite(declaredLength) &&
        declaredLength > options.maxBytes
      ) {
        await response.body?.cancel().catch(() => undefined);
        throw new PdfDownloadError(
          "PDF_TOO_LARGE",
          `PDF 超过大小上限（${Math.round(options.maxBytes / 1024 / 1024)} MB）。`,
        );
      }

      let buffer: Buffer;
      let truncated: boolean;
      try {
        ({ buffer, truncated } = await readCapped(
          response,
          options.maxBytes + 1,
          armIdleTimer,
        ));
      } catch (error) {
        if (options.signal?.aborted) {
          throw new PdfDownloadError(
            "PDF_DOWNLOAD_ABORTED",
            "PDF 下载已取消。",
          );
        }
        if (stalled) {
          throw new PdfDownloadError(
            "PDF_DOWNLOAD_TIMEOUT",
            `PDF 下载超时：${Math.max(1, Math.round(options.timeoutMs / 1000))} 秒内没有收到新数据。`,
          );
        }
        throw new PdfDownloadError(
          "PDF_DOWNLOAD_FAILED",
          `下载 PDF 失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (truncated || buffer.length > options.maxBytes) {
        throw new PdfDownloadError(
          "PDF_TOO_LARGE",
          `PDF 超过大小上限（${Math.round(options.maxBytes / 1024 / 1024)} MB）。`,
        );
      }
      if (
        buffer.length < 5 ||
        buffer.subarray(0, 5).toString("latin1") !== "%PDF-"
      ) {
        throw new PdfDownloadError(
          "PDF_NOT_PDF",
          "下载内容不是有效的 PDF 文件（可能需要登录或链接已失效）。",
        );
      }

      const tmp = path.join(
        path.dirname(targetPath),
        `.codefly-pdf-${process.pid}-${randomUUID()}`,
      );
      await writeFile(tmp, buffer, { mode: 0o600 });
      try {
        await rename(tmp, targetPath);
      } catch (error) {
        await unlink(tmp).catch(() => undefined);
        throw error;
      }
      return targetPath;
    } finally {
      if (idleTimer !== null) clearTimeout(idleTimer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
  throw new PdfDownloadError(
    "PDF_DOWNLOAD_FAILED",
    "PDF 下载重定向次数过多。",
  );
}
