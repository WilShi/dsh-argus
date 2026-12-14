declare module '*.css' {
  const text: string
  export default text
}

declare const __PLUGIN_VERSION__: string

declare module '@deepseek-ai/dsh-client-store' {
  export function defineStore<S, A>(def: { init: () => S; actions: A }): unknown
}
declare module 'pdfjs-dist/legacy/build/pdf.worker.min.mjs' {
  const text: string
  export default text
}
declare module '*.woff2' {
  const url: string
  export default url
}
