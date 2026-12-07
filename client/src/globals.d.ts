declare module "*.css";
declare module "*.webp" {
  const src: string;
  export default src;
}
declare module "pdfjs-dist/build/pdf.worker.min.mjs" {
  const url: string;
  export default url;
}
