/**
 * @hcloud/core re-export shim. The implementation lives in packages/core so the web
 * build, the Capacitor shell and (later) Tauri all share one decision.
 */
export * from '@hcloud/core/workerSupport';
