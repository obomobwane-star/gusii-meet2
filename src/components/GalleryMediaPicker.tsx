import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Video, Link2, Check, X, Loader2 } from 'lucide-react';
import { PRESET_PORTRAITS } from '../constants';
import { MediaFolder, uploadMediaFile, UploadedMediaResult } from '../lib/mediaUpload';
import { SafeImage } from './SafeImage';

export interface SelectedMediaValue {
  url: string;
  mediaType: 'photo' | 'video';
  durationSec?: number;
}

interface GalleryMediaPickerProps {
  uid: string;
  folder: MediaFolder;
  mode: 'photo' | 'video' | 'both';
  value: SelectedMediaValue | null;
  onChange: (next: SelectedMediaValue | null) => void;
  showPresets?: boolean;
  compact?: boolean;
  uploadingStateChange?: (uploading: boolean) => void;
  label?: string;
}

export const GalleryMediaPicker: React.FC<GalleryMediaPickerProps> = ({
  uid,
  folder,
  mode,
  value,
  onChange,
  showPresets = true,
  compact = false,
  uploadingStateChange,
  label,
}) => {
  const galleryPhotoRef = useRef<HTMLInputElement>(null);
  const cameraPhotoRef = useRef<HTMLInputElement>(null);
  const galleryVideoRef = useRef<HTMLInputElement>(null);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [localPreview, setLocalPreview] = useState<{ url: string; mediaType: 'photo' | 'video' } | null>(null);
  const [error, setError] = useState('');
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');

  useEffect(() => {
    uploadingStateChange?.(uploading);
  }, [uploading, uploadingStateChange]);

  useEffect(() => {
    return () => {
      if (localPreview?.url.startsWith('blob:')) {
        URL.revokeObjectURL(localPreview.url);
      }
    };
  }, [localPreview]);

  const setPreview = (nextUrl: string, mediaType: 'photo' | 'video') => {
    setLocalPreview((prev) => {
      if (prev?.url.startsWith('blob:')) URL.revokeObjectURL(prev.url);
      return { url: nextUrl, mediaType };
    });
  };

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isVideo = file.type.startsWith('video/');
    const isImage = file.type.startsWith('image/');
    if (mode === 'photo' && !isImage) {
      setError('Please pick a photo from your gallery.');
      return;
    }
    if (mode === 'video' && !isVideo) {
      setError('Please pick a video file (MP4, WebM, MOV) from your gallery.');
      return;
    }
    if (!isImage && !isVideo) {
      setError('Unsupported file type. Choose a photo or video.');
      return;
    }

    setError('');
    setProgress(5);
    setUploading(true);
    const previewUrl = URL.createObjectURL(file);
    setPreview(previewUrl, isVideo ? 'video' : 'photo');

    try {
      const result: UploadedMediaResult = await uploadMediaFile({
        file,
        folder,
        uid,
        onProgress: (pct) => setProgress(Math.max(5, pct)),
      });
      onChange({
        url: result.url,
        mediaType: result.mediaType,
        ...(result.durationSec !== undefined ? { durationSec: result.durationSec } : {}),
      });
      setLocalPreview((prev) => {
        if (prev?.url.startsWith('blob:')) URL.revokeObjectURL(prev.url);
        return null;
      });
      setProgress(100);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      setError(msg);
      setLocalPreview((prev) => {
        if (prev?.url.startsWith('blob:')) URL.revokeObjectURL(prev.url);
        return null;
      });
      setShowUrlInput(true);
    } finally {
      setUploading(false);
    }
  };

  const handleApplyUrl = () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('https://') && !trimmed.startsWith('/src/assets/images/')) {
      setError('Media link must start with https://');
      return;
    }
    setError('');
    const guessedType: 'photo' | 'video' =
      mode === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(trimmed) ? 'video' : 'photo';
    onChange({ url: trimmed.slice(0, 1000), mediaType: guessedType });
    setUrlDraft('');
    setShowUrlInput(false);
  };

  const previewUrl = localPreview?.url || value?.url || '';
  const previewType = localPreview?.mediaType || value?.mediaType || (mode === 'video' ? 'video' : 'photo');

  return (
    <div className="space-y-3">
      {label && <p className="text-xs font-semibold text-[#050505]">{label}</p>}

      {/* Hidden native inputs so mobile gallery & camera work cleanly */}
      <input
        ref={galleryPhotoRef}
        type="file"
        accept="image/*"
        onChange={handleFilePicked}
        className="hidden"
      />
      <input
        ref={cameraPhotoRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilePicked}
        className="hidden"
      />
      <input
        ref={galleryVideoRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        onChange={handleFilePicked}
        className="hidden"
      />

      {/* Action Buttons: Fresh from Gallery / Camera / Video */}
      <div className="flex flex-wrap gap-2">
        {(mode === 'photo' || mode === 'both') && (
          <>
            <button
              type="button"
              disabled={uploading}
              onClick={() => galleryPhotoRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <ImagePlus className="w-4 h-4" />
              Gallery photo
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => cameraPhotoRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#45BD62]" />
              Camera
            </button>
          </>
        )}
        {(mode === 'video' || mode === 'both') && (
          <button
            type="button"
            disabled={uploading}
            onClick={() => galleryVideoRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FEE4E2] hover:bg-[#FECDCA] text-[#E41E3F] text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Video className="w-4 h-4" />
            Gallery video
          </button>
        )}
        <button
          type="button"
          onClick={() => setShowUrlInput((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#65676B] text-xs font-semibold transition-colors cursor-pointer"
        >
          <Link2 className="w-3.5 h-3.5" />
          Link
        </button>
      </div>

      {/* Upload Progress */}
      {uploading && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#1877F2]">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Uploading from gallery...
            </span>
            <span className="tabular-nums">{progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#E4E6EB] overflow-hidden">
            <div
              className="h-full bg-[#1877F2] transition-all duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {/* Optional URL Input */}
      {showUrlInput && (
        <div className="flex items-center gap-2">
          <input
            type="url"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder={
              mode === 'video' ? 'Paste video link (https://...mp4)' : 'Paste image or video link (https://...)'
            }
            className="flex-1 px-3 py-2 text-xs bg-[#F0F2F5] border border-[#E4E6EB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
          />
          <button
            type="button"
            onClick={handleApplyUrl}
            className="px-3 py-2 rounded-lg bg-[#1877F2] text-white text-xs font-bold cursor-pointer"
          >
            Use
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-start justify-between gap-2 text-xs text-[#D92D20] bg-[#FEE4E2] px-3 py-2 rounded-lg">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} className="shrink-0 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Preview Box (when not compact or when media selected) */}
      {!compact && previewUrl && (
        <div className="relative rounded-xl overflow-hidden border border-[#E4E6EB] bg-[#1C1E21] aspect-[4/3] max-h-64">
          {previewType === 'video' ? (
            <video
              src={previewUrl}
              controls
              playsInline
              muted
              className="w-full h-full object-contain"
            />
          ) : (
            <SafeImage src={previewUrl} alt="Selected preview" className="w-full h-full object-cover" />
          )}
          {!uploading && value && (
            <button
              type="button"
              onClick={() => onChange(null)}
              aria-label="Remove selected media"
              className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/80 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Optional preset studio portraits for photo mode */}
      {showPresets && mode !== 'video' && (
        <div>
          <p className="text-[11px] font-medium text-[#65676B] mb-1.5">Or pick a studio portrait</p>
          <div className="grid grid-cols-5 gap-1.5">
            {PRESET_PORTRAITS.map((preset) => {
              const selected = value?.mediaType === 'photo' && value.url === preset.url;
              return (
                <button
                  type="button"
                  key={preset.url}
                  onClick={() => {
                    setError('');
                    onChange({ url: preset.url, mediaType: 'photo' });
                  }}
                  title={preset.label}
                  className={`relative aspect-square rounded-lg overflow-hidden border-2 cursor-pointer ${
                    selected ? 'border-[#1877F2]' : 'border-transparent hover:border-[#CCD0D5]'
                  }`}
                >
                  <SafeImage src={preset.url} alt={preset.label} className="w-full h-full object-cover" />
                  {selected && (
                    <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#1877F2] text-white flex items-center justify-center">
                      <Check className="w-2.5 h-2.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
