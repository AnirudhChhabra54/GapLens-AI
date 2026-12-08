// ==============================================================================
// GapLens AI — Safe HTTP JSON Response Parser
// Prevents crashes when APIs return HTML error pages, empty bodies, or 413/429.
// ==============================================================================

export async function readJsonResponse<T = Record<string, any>>(res: Response): Promise<T & { error?: string }> {
  const text = await res.text();
  if (!text) {
    return (res.ok
      ? {}
      : { error: friendlyStatusMessage(res.status) }) as T & { error?: string };
  }

  try {
    return JSON.parse(text) as T & { error?: string };
  } catch {
    return {
      error: friendlyStatusMessage(res.status),
    } as T & { error?: string };
  }
}

function friendlyStatusMessage(status: number): string {
  if (status === 401) {
    return "Your session has expired. Please sign in again to continue.";
  }
  if (status === 403) {
    return "You do not have access to this workspace resource.";
  }
  if (status === 413) {
    return "The file is too large to send inline. Try a smaller file or wait for direct storage upload.";
  }
  if (status === 429) {
    return "Too many requests right now. Please wait a moment and try again.";
  }
  if (status >= 500) {
    return `The server encountered an issue (${status}). Please try again shortly.`;
  }
  return `Unexpected server response (${status}). Please try again.`;
}
