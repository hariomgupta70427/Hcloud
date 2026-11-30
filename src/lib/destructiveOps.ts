/**
 * @hcloud/core re-export shim. The implementation moved to packages/core in the
 * Stage C extraction so web, Android and Windows share one copy; this path keeps
 * every existing import (and test) working unchanged.
 */
export * from '@hcloud/core/destructiveOps';
