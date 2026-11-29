// esbuild bundles CSS imports; TypeScript needs an ambient declaration for side-effect imports.
declare module '*.css';

// Images are emitted as files by esbuild; importing one yields its URL.
declare module '*.png' {
  const url: string;
  export default url;
}
