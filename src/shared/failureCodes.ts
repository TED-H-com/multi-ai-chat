import { decodeError } from './errors';

/**
 * Every key the extension reports a failure with. A diagnostic keeps only
 * these, so text that merely looks like an envelope, as when an answer quotes
 * one, can never put its own words into a diagnostic. Only the worker reports
 * diagnostics, so content scripts and the panel do not load this list.
 */
export const FAILURE_KEYS: ReadonlySet<string> = new Set([
  'error.empty_message',
  'error.existing_draft',
  'error.hackmd_failed',
  'error.hackmd_no_link',
  'error.input_disappeared',
  'error.input_injection_failed',
  'error.input_not_found',
  'error.navigated_away',
  'error.no_response_text',
  'error.no_selection',
  'error.no_target',
  'error.not_ready',
  'error.open_unready_failed',
  'error.provider_change_busy',
  'error.provider_change_failed',
  'error.provider_standby',
  'error.providers_not_ready',
  'error.recovery_timeout',
  'error.recovery_unavailable',
  'error.reloaded',
  'error.response_in_progress',
  'error.send_action_disabled',
  'error.send_action_unavailable',
  'error.send_failed',
  'error.send_rejected',
  'error.send_unconfirmed',
  'error.tab_closed',
  'error.timeout',
  'error.worker_stopped',
  'recovery.failure.prompt_insertion',
  'settings.meta_permission_denied',
]);

const UNSTRUCTURED = 'unstructured_provider_error';

/** A content-free diagnostic code for a failure reason. */
export function failureCode(reason: string): string {
  const key = decodeError(reason)?.key;
  return key && FAILURE_KEYS.has(key) ? key : UNSTRUCTURED;
}

/** Whether a code that a content script reported is one of these codes. */
export function isFailureCode(code: unknown): code is string {
  return typeof code === 'string' && (code === UNSTRUCTURED || FAILURE_KEYS.has(code));
}
