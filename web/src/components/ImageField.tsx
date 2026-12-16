import { ImagePlus, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { useApi } from "../api/ApiProvider";
import { describeError, isApiError } from "../api/errors";
import { IMAGE_ACCEPT_ATTRIBUTE, isImageError, uploadImage } from "../lib/image";
import type { ImagePreparer } from "../lib/image";
import { Button } from "./Button";
import { InlineError } from "./Feedback";

interface ImageFieldProps {
  /** The key the form will send. Undefined means the recipe has no photo. */
  readonly imageKey: string | undefined;
  /** The stored photo's address, for a recipe that is being edited. */
  readonly storedImageUrl?: string;
  readonly storedImageKey?: string;
  readonly onChange: (imageKey: string | undefined) => void;
  /** The form must not be sent while a photo is still going up. */
  readonly onBusyChange: (busy: boolean) => void;
  /** Tests replace the canvas work, which jsdom does not have. */
  readonly prepare?: ImagePreparer;
}

const describeUploadError = (error: unknown): string => {
  if (isImageError(error)) return error.message;
  if (isApiError(error)) return describeError(error);
  return "The photo did not upload. Try again.";
};

/** Chooses, uploads, previews, replaces, and removes the recipe photo. */
export const ImageField = ({
  imageKey,
  storedImageUrl,
  storedImageKey,
  onChange,
  onBusyChange,
  prepare,
}: ImageFieldProps) => {
  const api = useApi();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // An object URL holds the file in memory until it is released.
  useEffect(
    () => () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    },
    [localPreview],
  );

  const showsStored = imageKey !== undefined && imageKey === storedImageKey;
  const preview = localPreview ?? (showsStored ? storedImageUrl : undefined);

  const setBusy = (busy: boolean): void => {
    setUploading(busy);
    onBusyChange(busy);
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    // The same file can be chosen again after an error.
    event.target.value = "";
    if (!file) return;

    setError(null);
    setBusy(true);
    try {
      const uploaded = await uploadImage(file, { api, ...(prepare && { prepare }) });
      setLocalPreview(URL.createObjectURL(file));
      onChange(uploaded.imageKey);
    } catch (caught) {
      setError(describeUploadError(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = (): void => {
    setLocalPreview(null);
    setError(null);
    onChange(undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={IMAGE_ACCEPT_ATTRIBUTE}
        onChange={(event) => void onFile(event)}
        disabled={uploading}
        // With a photo in place, the "Replace photo" button is the way in.
        tabIndex={preview ? -1 : undefined}
        aria-label="Recipe photo"
        className="peer sr-only"
        aria-describedby={`${inputId}-hint`}
      />

      {preview ? (
        <div className="relative aspect-[16/10] max-w-xl overflow-hidden rounded-photo bg-rail">
          <img src={preview} alt="The photo for this recipe" className="size-full object-cover" />
          {uploading && (
            <div className="absolute inset-0 flex items-center justify-center bg-rail/70 text-rail-text">
              <LoaderCircle className="size-6 animate-spin" aria-hidden="true" />
            </div>
          )}
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className="flex aspect-[16/10] max-w-xl cursor-pointer flex-col items-center justify-center gap-3 rounded-photo border-2 border-dashed border-line-strong bg-surface px-6 text-center transition-colors duration-150 hover:border-leaf hover:bg-leaf-soft/40 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-leaf"
        >
          {uploading ? (
            <LoaderCircle className="size-8 animate-spin text-leaf" aria-hidden="true" />
          ) : (
            <ImagePlus className="size-8 text-leaf" aria-hidden="true" />
          )}
          <span className="font-semibold text-ink">
            {uploading ? "Uploading the photo" : "Add a photo"}
          </span>
          <span className="max-w-[36ch] text-sm text-ink-faint">
            A recipe with no photo shows a cover of colour and type.
          </span>
        </label>
      )}

      <p id={`${inputId}-hint`} className="text-sm text-ink-faint">
        JPEG, PNG, or WebP. A large photo is resized on this device before it goes up.
      </p>

      <p role="status" className="sr-only">
        {uploading ? "Uploading the photo" : preview ? "Photo ready" : ""}
      </p>

      {preview && (
        <div className="flex flex-wrap gap-2.5">
          <Button
            variant="outline"
            size="sm"
            busy={uploading}
            onClick={() => inputRef.current?.click()}
          >
            Replace photo
          </Button>
          <Button variant="quiet" size="sm" onClick={remove} disabled={uploading}>
            Remove photo
          </Button>
        </div>
      )}

      {error && <InlineError>{error}</InlineError>}
    </div>
  );
};
