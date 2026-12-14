import { visionOcr } from "./api";

type ImageSource = File | Blob | HTMLCanvasElement;

async function encodeJpeg(
  image: ImageSource,
  maxSize = 1_600,
  quality = 0.82,
): Promise<string> {
  const source: CanvasImageSource =
    image instanceof HTMLCanvasElement ? image : await createImageBitmap(image);
  const width = "width" in source ? Number(source.width) : 0;
  const height = "height" in source ? Number(source.height) : 0;
  if (!width || !height) throw new Error("图片尺寸无效。");

  const scale = Math.min(1, maxSize / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法创建图片画布。");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (source instanceof ImageBitmap) source.close();

  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const data = dataUrl.split(",")[1];
  if (!data) throw new Error("图片编码失败。");
  return data;
}

/**
 * 本地 OCR 失败时的视觉兜底：
 * 图片压缩到 1600px / JPEG 后发送给本地 API，由配置的模型逐字转录。
 */
export async function recognizeWithVision(
  image: ImageSource,
  page: number,
): Promise<string> {
  let data = await encodeJpeg(image);
  if (data.length > 2_400_000) {
    data = await encodeJpeg(image, 1_200, 0.6);
  }
  if (data.length > 2_500_000) {
    throw new Error("图片过大，视觉兜底无法发送。");
  }

  const result = await visionOcr({
    page,
    media_type: "image/jpeg",
    data,
  });
  if (!result.ok || !result.data) {
    throw new Error(result.error ?? "视觉识别失败。");
  }
  return result.data.text;
}
