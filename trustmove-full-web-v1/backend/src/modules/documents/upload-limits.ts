/**
 * Single source of truth for the upload size cap.
 * Read once per call so tests can vary MAX_FILE_SIZE; both the multer
 * interceptor limit (evaluated at decoration time) and the service-level
 * validation use the same value.
 */
export function maxUploadFileSizeBytes(): number {
  return parseInt(process.env.MAX_FILE_SIZE ?? '10485760', 10); // 10 MB
}
