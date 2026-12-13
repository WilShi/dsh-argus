declare module '*.css' {
  const text: string
  export default text
}

declare module '@deepseek-ai/dsh-client-store' {
  export function defineStore<S, A>(def: { init: () => S; actions: A }): unknown
}
