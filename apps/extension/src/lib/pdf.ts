import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { SourceBlock } from "@fitproof/contracts";
import { recognizeText, type OcrProgressListener } from "./ocr";
import { recognizeWithVision } from "./vision";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const MAX_RESUME_BYTES = 10 * 1024 * 1024;

export interface ResumeDocumentMeta {
  document_id: string;
  name: string;
  mime: string;
  size: number;
  hash: string;
  pages: number;
  created_at: string;
  blocks: SourceBlock[];
}

export interface ExtractOptions {
  /** 本地 OCR 失败/无文字时，是否允许把页面图片发给模型做视觉兜底。 */
  allowVisionFallback?: boolean;
}

export class ResumeExtractError extends Error {
  constructor(
    public readonly code: "TOO_LARGE" | "UNSUPPORTED" | "NO_TEXT" | "EXTRACT_FAILED",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ResumeExtractError";
  }
}

type PdfPage = Awaited<
  ReturnType<Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>["getPage"]>
>;

async function renderPageToCanvas(page: PdfPage): Promise<HTMLCanvasElement> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 2_400 / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("CANVAS_UNAVAILABLE");
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

async function recognizePageWithFallback(
  canvas: HTMLCanvasElement,
  pageNumber: number,
  allowVision: boolean,
  onProgress?: OcrProgressListener,
): Promise<string> {
  let localFailure: unknown = null;
  try {
    const text = await recognizeText(canvas, (progress) => {
      onProgress?.({
        status: `${progress.status} · 第 ${pageNumber} 页`,
        progress: progress.progress,
      });
    });
    if (text.trim()) return text;
  } catch (error) {
    localFailure = error;
  }

  if (!allowVision) {
    if (localFailure) throw localFailure;
    return "";
  }

  onProgress?.({
    status: `本地 OCR 未识别，改用模型视觉 · 第 ${pageNumber} 页`,
    progress: 0.2,
  });
  return recognizeWithVision(canvas, pageNumber);
}

export async function extractPdf(
  file: File,
  onProgress?: OcrProgressListener,
  options: ExtractOptions = {},
): Promise<SourceBlock[]> {
  let pdfDocument: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]> | null = null;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    pdfDocument = await pdfjs.getDocument({ data }).promise;
    const blocks: SourceBlock[] = [];
    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
      const page = await pdfDocument.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => {
          if (!("str" in item)) return "";
          return `${item.str}${item.hasEOL ? "\n" : ""}`;
        })
        .join("")
        .trim();

      if (text) {
        blocks.push({
          block_id: `page-${pageNumber}`,
          page: pageNumber,
          text,
        });
        continue;
      }

      // 扫描页没有文本层，渲染成图片后本地 OCR。
      onProgress?.({
        status: `OCR 识别中 · 第 ${pageNumber}/${pdfDocument.numPages} 页`,
        progress: (pageNumber - 1) / Math.max(1, pdfDocument.numPages),
      });
      const canvas = await renderPageToCanvas(page);
      const ocrText = await recognizePageWithFallback(
        canvas,
        pageNumber,
        Boolean(options.allowVisionFallback),
        onProgress,
      );
      canvas.width = 0;
      canvas.height = 0;
      if (ocrText) {
        blocks.push({
          block_id: `page-${pageNumber}-ocr`,
          page: pageNumber,
          text: ocrText,
        });
      }
    }

    if (blocks.length === 0) {
      throw new ResumeExtractError(
        "NO_TEXT",
        "PDF 中没有可提取的文本；扫描件 OCR 也未识别到文字，请换清晰文件或 TXT。",
      );
    }
    return blocks;
  } catch (error) {
    if (error instanceof ResumeExtractError) throw error;
    throw new ResumeExtractError(
      "EXTRACT_FAILED",
      "PDF 提取/OCR 失败；扫描件请确认文字清晰，或改用 TXT。",
      { cause: error },
    );
  } finally {
    await pdfDocument?.destroy();
  }
}

export async function extractImage(
  file: File,
  onProgress?: OcrProgressListener,
  options: ExtractOptions = {},
): Promise<SourceBlock[]> {
  try {
    onProgress?.({ status: "OCR 识别图片中", progress: 0 });
    let text = "";
    let localFailure: unknown = null;
    try {
      text = await recognizeText(file, onProgress);
    } catch (error) {
      localFailure = error;
    }

    if (!text.trim() && options.allowVisionFallback) {
      onProgress?.({ status: "本地 OCR 未识别，改用模型视觉识别", progress: 0.2 });
      text = await recognizeWithVision(file, 1);
    }

    if (!text.trim()) {
      if (localFailure) throw localFailure;
      throw new ResumeExtractError(
        "NO_TEXT",
        "图片中没有识别到文字；请换清晰图片，或改用 TXT。",
      );
    }
    return [{ block_id: "page-1-ocr", page: 1, text }];
  } catch (error) {
    if (error instanceof ResumeExtractError) throw error;
    throw new ResumeExtractError(
      "EXTRACT_FAILED",
      error instanceof Error && error.message.includes("视觉")
        ? error.message
        : "图片 OCR 失败；请确认图片清晰，或改用 TXT。",
      { cause: error },
    );
  }
}

export async function extractTxt(file: File): Promise<SourceBlock[]> {
  try {
    const text = (await file.text()).trim();
    if (!text) {
      throw new ResumeExtractError("NO_TEXT", "TXT 文件为空。");
    }
    return [{ block_id: "page-1", page: 1, text }];
  } catch (error) {
    if (error instanceof ResumeExtractError) throw error;
    throw new ResumeExtractError("EXTRACT_FAILED", "TXT 读取失败。", { cause: error });
  }
}

export async function extractResume(
  file: File,
  onProgress?: OcrProgressListener,
  options: ExtractOptions = {},
): Promise<SourceBlock[]> {
  if (file.size > MAX_RESUME_BYTES) {
    throw new ResumeExtractError("TOO_LARGE", "文件超过 10 MB。");
  }
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || file.type === "application/pdf") {
    return extractPdf(file, onProgress, options);
  }
  if (name.endsWith(".txt") || file.type === "text/plain") {
    return extractTxt(file);
  }
  if (
    file.type.startsWith("image/") ||
    /\.(png|jpe?g|webp|bmp)$/.test(name)
  ) {
    return extractImage(file, onProgress, options);
  }
  throw new ResumeExtractError("UNSUPPORTED", "只支持 PDF / TXT / PNG / JPG 简历。");
}

export async function hashBlocks(blocks: SourceBlock[]): Promise<string> {
  const text = blocks.map((block) => `${block.block_id}\n${block.text}`).join("\n\n");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function fallbackMime(file: File): string {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".bmp")) return "image/bmp";
  return "text/plain";
}

export function createDocumentMeta(
  file: File,
  blocks: SourceBlock[],
  hash: string,
): ResumeDocumentMeta {
  return {
    document_id: `resume-${hash.slice(0, 16)}`,
    name: file.name,
    mime: file.type || fallbackMime(file),
    size: file.size,
    hash,
    pages: blocks.length,
    created_at: new Date().toISOString(),
    blocks,
  };
}
