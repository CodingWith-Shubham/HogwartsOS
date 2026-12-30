'use client';

import { useRef, useState } from 'react';
import { FileText, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

const MAX_MB = 200;
const IMAGE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v|ogv)$/i;

/** Reference images and videos on a client profile. Used by the client, the team and the editors. */
export function ReferenceFiles({
  value,
  onAdd,
  onRemove,
  upload,
  onBusyChange,
  readOnly = false,
}: {
  value: string[];
  onAdd: (url: string) => void;
  onRemove: (url: string) => void;
  /** Sends one file and returns the response of the upload route. */
  upload: (form: FormData) => Promise<Response>;
  onBusyChange: (busy: boolean) => void;
  readOnly?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState('');

  const addFiles = async (files: File[]) => {
    onBusyChange(true);
    let added = 0;
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      if (!/^(image|video)\//.test(file.type) || file.type === 'image/svg+xml') {
        toast.error(`${file.name} is not an image or a video`);
        continue;
      }
      if (file.size > MAX_MB * 1024 * 1024) {
        toast.error(`${file.name} is over ${MAX_MB} MB`, { description: 'Paste a link to it instead.' });
        continue;
      }
      setProgress(`Uploading ${i + 1} of ${files.length}`);
      try {
        const form = new FormData();
        form.append('attachment', file);
        const res = await upload(form);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) throw new Error(data.error || 'The server did not accept it');
        onAdd(data.url);
        added += 1;
      } catch (error) {
        toast.error(`${file.name} was not uploaded`, { description: error instanceof Error ? error.message : undefined });
      }
    }
    setProgress('');
    onBusyChange(false);
    if (added > 0) toast.success(`${added} ${added === 1 ? 'file' : 'files'} uploaded`, { description: 'Save the profile to keep them.' });
  };

  return (
    <div className="space-y-3">
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={input}
            type="file"
            multiple
            accept="image/*,video/*"
            className="hidden"
            aria-label="Add images and videos"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length > 0) void addFiles(files);
            }}
          />
          <Button type="button" variant="outline" size="sm" disabled={Boolean(progress)} onClick={() => input.current?.click()}>
            <Upload className="mr-1.5 h-3.5 w-3.5" />
            {progress || 'Add images or videos'}
          </Button>
          <p className="text-[13px] text-muted-foreground">Up to {MAX_MB} MB each. Paste a link for anything larger.</p>
        </div>
      )}
      {value.length === 0 ? (
        readOnly && <p className="text-[13px] text-muted-foreground">No reference files yet</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {value.map((url, i) => (
            <li key={url} className="relative overflow-hidden rounded-lg border bg-muted/30">
              {IMAGE.test(url) ? (
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Reference ${i + 1}`} loading="lazy" className="aspect-video w-full object-cover" />
                </a>
              ) : VIDEO.test(url) ? (
                <video src={url} controls preload="metadata" playsInline aria-label={`Reference video ${i + 1}`} className="aspect-video w-full bg-black" />
              ) : (
                <a href={url} target="_blank" rel="noopener noreferrer" className="flex aspect-video items-center justify-center gap-2 p-3 text-[13px] underline underline-offset-4">
                  <FileText className="h-4 w-4 shrink-0" /> Open file {i + 1}
                </a>
              )}
              {!readOnly && (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="absolute right-1.5 top-1.5 h-7 w-7"
                  aria-label={`Remove reference ${i + 1}`}
                  onClick={() => onRemove(url)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
