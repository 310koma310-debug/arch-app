// ========================================
// 写真の自動縮小
// スマホの写真（数MB〜十数MB）を、アップロード前に
// 長い辺 maxSize ピクセルの JPEG に縮めて、速く・軽くする
// ========================================

const RESIZABLE_TYPES = ["image/jpeg", "image/png", "image/webp"];

async function decode(file) {
  // 写真の向き（EXIF）を正しく反映して読み込む
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // 古いブラウザは下の方法で読む
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function resizeImage(file, { maxSize = 2048, quality = 0.85 } = {}) {
  if (!file || !RESIZABLE_TYPES.includes(file.type)) return file;

  let source;
  try {
    source = await decode(file);
  } catch {
    // 読めない画像はそのまま送る（容量の確認は呼び出し側で行う）
    return file;
  }

  const width = source.width;
  const height = source.height;
  const scale = Math.min(1, maxSize / Math.max(width, height));

  // 十分小さく軽い画像は、そのまま使う
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) {
    source.close?.();
    return file;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);

  const context = canvas.getContext("2d");
  // 透明部分が黒くならないよう白で塗ってから描く
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();

  const blob = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", quality)
  );

  if (!blob || blob.size >= file.size) return file;

  const baseName = file.name.replace(/\.[^.]+$/, "") || "image";
  return new File([blob], `${baseName}.jpg`, {
    type: "image/jpeg",
    lastModified: Date.now()
  });
}
