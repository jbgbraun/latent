// WGSL shaders imported via Vite's ?raw suffix are plain strings
declare module '*.wgsl?raw' {
  const src: string
  export default src
}
