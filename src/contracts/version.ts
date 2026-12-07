/**
 * Contract version. Any change to a type in src/contracts/** after the freeze
 * must bump this and be made by the integration owner only (see docs/adr/0001).
 */
export const CONTRACT_VERSION = '0.1.0-initial-frozen' as const;
export type ContractVersion = typeof CONTRACT_VERSION;
