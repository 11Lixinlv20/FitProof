import Tesseract from "tesseract.js";

type OcrWorker = Awaited<ReturnType<typeof Tesseract.createWorker>>;

export interface OcrProgress {
  status: string;
  progress: number;
}

export type OcrProgressListener = (progress: OcrProgress) => void;

let workerPromise: Promise<OcrWorker> | null = null;
let progressListener: OcrProgressListener | null = null;

function asset(path: string): string {
  return chrome.runtime.getURL(`ocr/${path}`);
}

async function getWorker(): Promise<OcrWorker> {
  if (!workerPromise) {
    workerPromise = Tesseract.createWorker(
      ["chi_sim", "eng"],
      Tesseract.OEM.LSTM_ONLY,
      {
        workerPath: asset("worker.min.js"),
        corePath: chrome.runtime.getURL("ocr"),
        langPath: chrome.runtime.getURL("ocr"),
        gzip: false,
        workerBlobURL: false,
        logger: (message) => {
          progressListener?.({
            status: message.status || "OCR 识别中",
            progress: Number.isFinite(message.progress) ? message.progress : 0,
          });
        },
        errorHandler: (error) => {
          console.warn("FitProof OCR worker error", error);
        },
      },
    ).catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

export async function recognizeText(
  image: File | Blob | HTMLCanvasElement,
  onProgress?: OcrProgressListener,
): Promise<string> {
  progressListener = onProgress ?? null;
  try {
    const worker = await getWorker();
    const result = await worker.recognize(image);
    return (result.data.text ?? "").trim();
  } finally {
    progressListener = null;
  }
}
