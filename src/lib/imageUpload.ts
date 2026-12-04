export function compressImageToDataUrl(
  file: File,
  maxSize = 480,
  quality = 0.78,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("READ_FILE_FAILED"));
    reader.onload = () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== "string") {
        reject(new Error("INVALID_IMAGE_DATA"));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error("IMAGE_LOAD_FAILED"));
      img.onload = () => {
        const ratio = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * ratio));
        const height = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        try {
          resolve(canvas.toDataURL("image/jpeg", quality));
        } catch {
          resolve(dataUrl);
        }
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function formatRelativeTime(timestamp: number, lang: "zh" | "en"): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return lang === "en" ? "Just now" : "剛剛";
  if (mins < 60) return lang === "en" ? `${mins} min ago` : `${mins} 分鐘前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return lang === "en" ? `${hrs} hr ago` : `${hrs} 小時前`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return lang === "en" ? "Yesterday" : "昨天";
  if (days < 7) return lang === "en" ? `${days}d ago` : `${days} 天前`;
  const d = new Date(timestamp);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
