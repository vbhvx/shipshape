/**
 * Streaming fallback for pages that read the session (cache components require a Suspense boundary
 * above any runtime data). The pages render their own chrome, so this stays minimal.
 */
export default function Loading() {
  return <div className="min-h-screen" aria-busy="true" aria-live="polite" />;
}
