// Vite `?url` imports of onnxruntime-web's runtime files (the captions Worker points ORT at the bundled copies, never a CDN).
declare module "*.wasm?url" {
  const url: string;
  export default url;
}
declare module "*.mjs?url" {
  const url: string;
  export default url;
}
