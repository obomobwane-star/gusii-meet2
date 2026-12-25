export const MAX_IMAGE_SOURCE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export type MediaFolder = 'posts' | 'stories' | 'profiles';

export interface UploadedMediaResult {
  url: string;
  mediaType: 'photo' | 'video';
  sizeBytes: number;
  durationSec?: number;
}

export async function compressImageFile(
  file: File,
  maxDim = 1440,
  quality = 0.82
): Promise<Blob> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file from your gallery.');
  }
  if (file.size > MAX_IMAGE_SOURCE_BYTES) {
    throw new Error('Photo is too large (max 15 MB). Please choose a smaller image.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected photo.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    return blob || file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function probeVideoDurationSec(file: File): Promise<number | undefined> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    const done = (val?: number) => {
      URL.revokeObjectURL(objectUrl);
      resolve(val);
    };
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) {
        done(Math.min(600, Math.round(video.duration)));
      } else {
        done(undefined);
      }
    };
    video.onerror = () => done(undefined);
    video.src = objectUrl;
  });
}

export async function uploadMediaFile(options: {
  file: File;
  folder: MediaFolder;
  uid: string;
  onProgress?: (percent: number) => void;
}): Promise<UploadedMediaResult> {
  const { file, folder, uid, onProgress } = options;
  const isVideo = file.type.startsWith('video/');
  const isImage = file.type.startsWith('image/');

  if (!isVideo && !isImage) {
    throw new Error('Please choose a photo or video file from your gallery.');
  }

  let uploadBlob: Blob = file;
  let durationSec: number | undefined;

  if (isVideo) {
    if (file.size > MAX_VIDEO_BYTES) {
      throw new Error('Video must be 25 MB or smaller. Trim it in your gallery and try again.');
    }
    durationSec = await probeVideoDurationSec(file);
  } else {
    uploadBlob = await compressImageFile(file);
  }

  const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET;

  if (!cloudName || !uploadPreset) {
    throw new Error('Cloudinary is not configured. Check your .env.local settings.');
  }

  const resourceType = isVideo ? 'video' : 'image';
  const safeFolder = folder.replace(/[^a-z0-9_-]/gi, '');
  const formData = new FormData();

  formData.append('file', uploadBlob, isVideo ? file.name : 'photo.jpg');
  formData.append('upload_preset', uploadPreset);
  formData.append('folder', `gusii-meet/${uid}/${safeFolder}`);

  const result = await new Promise<{
    secure_url?: string;
    bytes?: number;
    duration?: number;
    error?: { message?: string };
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`
    );

    xhr.upload.onprogress = (event) => {
      if (onProgress && event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      let data: {
        secure_url?: string;
        bytes?: number;
        duration?: number;
        error?: { message?: string };
      };

      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        reject(new Error('Cloudinary returned an invalid response. Please try again.'));
        return;
      }

      if (xhr.status < 200 || xhr.status >= 300 || !data.secure_url) {
        reject(new Error(data.error?.message || 'Cloudinary upload failed. Please try again.'));
        return;
      }

      resolve(data);
    };

    xhr.onerror = () => reject(new Error('Network error while uploading. Check your internet connection.'));
    xhr.onabort = () => reject(new Error('Upload cancelled.'));
    xhr.send(formData);
  });

  onProgress?.(100);

  return {
    url: result.secure_url!,
    mediaType: isVideo ? 'video' : 'photo',
    sizeBytes: result.bytes ?? uploadBlob.size,
    ...(durationSec !== undefined
      ? { durationSec: result.duration ?? durationSec }
      : {}),
  };
}
