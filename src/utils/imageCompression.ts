const MAX_WIDTH_PX = 800;
const INITIAL_JPEG_QUALITY = 0.7;
const MAX_BASE64_CHARS = 150 * 1024; // < 150 KB Base64 string
const MAX_INPUT_FILE_BYTES = 20 * 1024 * 1024; // 20 MB safety guard

export function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) {
    return true;
  }
  return /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new Error(
          'El archivo seleccionado no es una imagen válida. Sube una foto en formato PNG, JPG o WEBP.'
        )
      );
    };
    img.src = objectUrl;
  });
}

export async function compressImageToBase64(file: File): Promise<string> {
  if (!isImageFile(file)) {
    throw new Error(
      'Formato no permitido: solo puedes subir archivos de imagen (PNG, JPG o WEBP).'
    );
  }

  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('La imagen supera el límite máximo permitido de 20 MB.');
  }

  const img = await loadImageFromFile(file);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  if (!srcWidth || !srcHeight) {
    throw new Error('No se pudieron leer las dimensiones de la imagen.');
  }

  let targetWidth = Math.min(MAX_WIDTH_PX, srcWidth);
  let targetHeight = Math.max(1, Math.round((srcHeight * targetWidth) / srcWidth));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no soporta compresión de imágenes en Canvas.');
  }

  const renderDataUrl = (width: number, height: number, quality: number): string => {
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  };

  let quality = INITIAL_JPEG_QUALITY;
  let dataUrl = renderDataUrl(targetWidth, targetHeight, quality);

  // Ensure resulting Base64 string remains strictly < 150 KB
  while (dataUrl.length >= MAX_BASE64_CHARS && quality > 0.35) {
    quality = Number((quality - 0.1).toFixed(2));
    dataUrl = renderDataUrl(targetWidth, targetHeight, quality);
  }

  while (dataUrl.length >= MAX_BASE64_CHARS && targetWidth > 320) {
    targetWidth = Math.round(targetWidth * 0.8);
    targetHeight = Math.max(1, Math.round((srcHeight * targetWidth) / srcWidth));
    dataUrl = renderDataUrl(targetWidth, targetHeight, quality);
  }

  if (dataUrl.length >= MAX_BASE64_CHARS) {
    throw new Error(
      'La imagen sigue siendo demasiado pesada tras comprimirla. Intenta con una captura más pequeña.'
    );
  }

  return dataUrl;
}
