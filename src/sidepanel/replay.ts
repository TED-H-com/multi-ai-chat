import type { AIProvider, WorkflowDiagnosticPayload } from '../shared/types';

export function planReplay(pending: AIProvider[], ready: AIProvider[], targets?: AIProvider[]) {
  const includeAssistant = ready.some(provider => pending.includes(provider));
  // A checking provider can become ready before the worker dispatches.
  // Don't let it join a Free turn built without its required context.
  return { includeAssistant, targets: includeAssistant ? targets : targets?.filter(provider => !pending.includes(provider)) };
}

export function replayAfterDiagnostic(
  pending: AIProvider[],
  diagnostic: Pick<WorkflowDiagnosticPayload, 'provider' | 'submission' | 'stage'>,
): AIProvider[] {
  if (diagnostic.submission !== 'submitted' && diagnostic.stage !== 'response_extracted') return pending;
  return pending.includes(diagnostic.provider) ? pending.filter(provider => provider !== diagnostic.provider) : pending;
}
