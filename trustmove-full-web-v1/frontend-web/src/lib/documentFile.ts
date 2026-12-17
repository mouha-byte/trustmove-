/**
 * Authorized document file helpers.
 *
 * Flow: the backend issues a short-lived signed URL via
 * GET /documents/:id/download (authenticated). We then fetch that URL to
 * obtain a Blob so downloads keep the original filename (the `download`
 * attribute is ignored for cross-origin URLs) and previews can use a
 * local object URL that we can revoke.
 */

import { documentService } from '../services/document.service';

export interface DocumentDownloadInfo {
  url: string;
  fileName: string;
  mimeType: string;
  expiresIn: number;
}

export interface AuthorizedDocumentFile {
  download: DocumentDownloadInfo;
  /** File content when the signed URL could be fetched; null → fall back to `download.url`. */
  blob: Blob | null;
}

export async function fetchAuthorizedDocumentBlob(documentId: string): Promise<AuthorizedDocumentFile> {
  const download = await documentService.download(documentId);
  try {
    const res = await fetch(download.url);
    if (!res.ok) return { download, blob: null };
    const blob = await res.blob();
    return { download, blob };
  } catch {
    return { download, blob: null };
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string, mimeType?: string): void {
  const type = mimeType || blob.type || 'application/octet-stream';
  const typedBlob = blob.type ? blob : new Blob([blob], { type });
  const objectUrl = URL.createObjectURL(typedBlob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName || 'document';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

export function triggerUrlDownload(url: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || 'document';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
