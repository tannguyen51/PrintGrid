/**
 * Hand-off from the guest instant quote to the model library. A visitor estimates a price, signs
 * in through the dialog (the page never reloads), then saves the very same file: the File object
 * and a pre-filled request form wait here in memory until the library page picks them up once.
 * A browser reload simply drops them; the visitor can pick the file again.
 */
export interface PendingUpload {
  file: File
  /** Pre-filled fields of the model request form ("phiếu yêu cầu"), keyed like ModelFormDialog. */
  requirements: Record<string, string>
}

let pending: PendingUpload | null = null

export function setPendingUpload(upload: PendingUpload) {
  pending = upload
}

/** The waiting upload, if any. Reading is side-effect free (safe in render and StrictMode). */
export function peekPendingUpload(): PendingUpload | null {
  return pending
}

/** Forget the waiting upload once the library page has offered it. */
export function clearPendingUpload() {
  pending = null
}
