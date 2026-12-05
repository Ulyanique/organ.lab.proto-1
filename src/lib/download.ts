/**
 * Browser download helper (labs-export style): saves text content as a
 * file via a temporary object URL. No-op safe to call in tests that stub
 * `URL.createObjectURL`.
 */
export function downloadTextFile(
  filename: string,
  text: string,
  mimeType = "application/json",
): void {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
