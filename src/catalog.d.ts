declare module 'virtual:game-assets' {
  const files: import('./addressables').FileInfo[];
  export const remote: import('./addressables').RemoteGroup[] | undefined;
  export const soundIds: string[];
  export const assetLabel: string;
  export const fullDecoder: boolean;
  export const assetMode: string;
  export const settingsEditor: { endpoint: string; url: string; fromEnvironment: boolean } | undefined;
  export default files;
}

declare module "*.wasm.zst?url" { const url: string; export default url; }
