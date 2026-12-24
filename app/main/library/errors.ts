export class LibraryError extends Error {
  constructor(public code: string, public libraryCreated = false) { super(code); }
}
export function errorCode(error: unknown): string {
  if (error instanceof LibraryError) return error.code;
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'ENOENT') return 'missing';
  if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') return 'busy';
  if (code === 'SQLITE_CORRUPT' || code === 'SQLITE_NOTADB') return 'corrupt';
  if (error instanceof Error && ['invalid-workspace','invalid-reader-state','invalid-position','invalid-note','empty-selection','cross-section-selection','non-text-selection'].includes(error.message)) return error.message;
  return 'io-failed';
}
