import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';

interface ReferenceUploaderProps {
  referenceUrl: string | null;
  onChange: (dataUrl: string | null) => void;
  log: (level: 'info' | 'success' | 'warning' | 'error', source: string, message: string) => void;
}

const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function ReferenceUploader({ referenceUrl, onChange, log }: ReferenceUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      log('error', 'reference', 'File is not an image.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      log('error', 'reference', 'Image is larger than 10 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      onChange(reader.result as string);
      log('success', 'reference', `Reference loaded: ${file.name} (${Math.round(file.size / 1024)} KB, local only — never uploaded)`);
    };
    reader.onerror = () => log('error', 'reference', 'Could not read that file.');
    reader.readAsDataURL(file);
  };

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {referenceUrl ? (
        <div className="flex items-center gap-3">
          <img
            src={referenceUrl}
            alt="Reference"
            className="h-20 w-20 rounded-xl border border-white/10 object-cover"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-teal-400">Reference loaded</p>
            <p className="font-mono text-[11px] text-zinc-500">Stored in memory only, never uploaded</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <button
              onClick={() => inputRef.current?.click()}
              className="rounded-lg border border-white/10 px-3 py-1.5 text-[12px] font-medium text-zinc-300 transition-colors hover:bg-white/5"
            >
              Replace
            </button>
            <button
              onClick={() => {
                onChange(null);
                log('info', 'reference', 'Reference cleared.');
              }}
              className="flex items-center justify-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-[12px] font-medium text-zinc-500 transition-colors hover:bg-white/5 hover:text-rose-400"
            >
              <X size={12} /> Remove
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-6 transition-colors ${
            dragOver
              ? 'border-teal-400/60 bg-teal-400/5'
              : 'border-white/15 hover:border-white/30 hover:bg-white/[0.03]'
          }`}
        >
          <ImagePlus size={20} className="text-zinc-500" />
          <span className="text-[13px] font-medium text-zinc-300">Upload reference image</span>
          <span className="text-center text-[11px] text-zinc-500">
            A photo of a likeness you own or have permission to use. Stays on this device.
          </span>
        </button>
      )}
    </div>
  );
}
