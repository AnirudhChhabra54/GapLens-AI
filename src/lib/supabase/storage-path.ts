// ==============================================================================
// GapLens AI — Storage Path Ownership & Traversal Guard
// Ensures every server-side Storage read, write, or delete stays strictly
// inside the authenticated user's `<userId>/<workspaceId>/` prefix.
// ==============================================================================

/**
 * Validates that a Supabase Storage object path belongs strictly to the
 * specified `(userId, workspaceId)` namespace and contains no traversal segments.
 */
export function isOwnedStoragePath(
  storagePath: string | null | undefined,
  userId: string,
  workspaceId: string
): boolean {
  if (!storagePath || !userId || !workspaceId) return false;
  if (storagePath.includes("\0") || storagePath.includes("\\")) return false;
  if (storagePath.startsWith("/")) return false;

  const segments = storagePath.split("/");
  if (segments.length < 3) return false;
  if (segments.some((seg) => seg.length === 0 || seg === "." || seg === "..")) {
    return false;
  }

  return segments[0] === userId && segments[1] === workspaceId;
}
