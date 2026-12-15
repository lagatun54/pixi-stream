/** Resource categories are application-defined, for example 'texture' or 'json'. */
export type AssetType = string;

export type AssetState = 'registered' | 'loading' | 'loaded' | 'error';

/** Metadata supplied when registering a resource; no resource is loaded. */
export interface AssetRegistration {
  readonly id: string;
  readonly src: string;
  readonly type: AssetType;
  /** Parser options forwarded to PixiJS; nested values must be treated as immutable. */
  readonly data?: Readonly<Record<string, unknown>>;
}

/** An immutable snapshot of a registered resource and its current state. */
export interface AssetDescriptor extends AssetRegistration {
  readonly state: AssetState;
}
