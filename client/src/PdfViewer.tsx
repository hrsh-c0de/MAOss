// Local PDF preview for the standalone build (replaces the Muse SDK
// PdfViewer). Renders the PDF in an iframe; the src is a data: URL or
// object URL produced by the attachment preview code.
export function PdfViewer({ src, ariaLabel }: { src: string; ariaLabel?: string }) {
  return (
    <iframe
      src={src}
      title={ariaLabel ?? "Attached PDF"}
      aria-label={ariaLabel}
      className="h-96 w-full border-0 bg-white"
    />
  );
}
