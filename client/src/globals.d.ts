declare module "*.css";
declare module "*.webp" {
  const src: string;
  export default src;
}
declare module "pdfjs-dist/build/pdf.worker.min.mjs" {
  export const WorkerMessageHandler: unknown;
}
