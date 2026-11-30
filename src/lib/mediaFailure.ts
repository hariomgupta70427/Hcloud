/**
 * @hcloud/core re-export shim. The implementation moved to packages/core in the
 * Stage C extraction so web, Android and Windows share one copy; this path keeps
 * every existing import (and test) working unchanged.
 *
 * Note: classifyMediaFailure's bridge probe is now a REQUIRED argument (core must
 * stay free of the web bridge import). The web call site passes selfTestBridge.
 */
export * from '@hcloud/core/mediaFailure';
