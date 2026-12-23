# API Specification

This document details the extension's core messaging API and data types, as defined in `src/shared/types.ts`.

## Core Types

### AIProvider
`'chatgpt' | 'claude' | 'gemini' | 'grok' | 'meta'`

### ChatMode
`'free' | 'debate' | 'consult' | 'coding' | 'roundtable'`

### ModeRoles
Roles are specific to the selected ChatMode.
- **DebateRoles**: `pro`, `con`, `judge`, `summary`
- **ConsultRoles**: `first`, `second`, `reviewer`, `summary`
- **CodingRoles**: `planner`, `reviewer`, `coder`, `tester`
- **RoundtableRoles**: `first`, `second`, `third`, `fourth`

### MessageAction
The system coordinates via Chrome message passing (`chrome.runtime.sendMessage` and `chrome.runtime.onMessage`). Valid `MessageAction`s are:
- `CHECK_STATUS`
- `STATUS_REPORT`
- `SEND_MESSAGE`
- `RESPONSE_CHUNK`
- `RESPONSE_DONE`
- `OPEN_LOGIN`
- `GET_CONNECTIONS`
- `SET_STANDBY_PROVIDER`
- `PROVIDER_SELECTION_UPDATE`
- `GET_PROVIDER_URLS`
- `RESET_PROVIDER_SESSIONS`
- `RESTORE_PROVIDER_SESSIONS`
- `CONNECTIONS_UPDATE`
- `WORKFLOW_STATUS`
- `WORKFLOW_DIAGNOSTIC`
- `ROLE_ASSIGNMENT`
- `STEP_RECOVERY_REQUIRED`
- `STEP_RECOVERY_PRESENTED`
- `RESOLVE_STEP_RECOVERY`
- `PROVIDER_REQUEST_STATE`
- `QUERY_PROVIDER_REQUEST_STATE`
- `CANCEL_WORKFLOW`
- `STOP_GENERATION`
- `PUBLISH_HACKMD`

## Core Payload Interfaces

### ExtensionMessage
The standard envelope for all cross-script messages.
```typescript
interface ExtensionMessage {
  action: MessageAction;
  provider?: AIProvider;
  requestId?: string;
  workflowId?: string;
  payload?: unknown;
}
```

### OPEN_LOGIN

Call this from the extension panel. Omit `payload` to focus the linked tab
or open the sign-in page. Pass `fresh: true` to open the provider's chat
entry point in a separate tab and leave the previous tab untouched. The panel
keeps the saved link until it captures a replacement thread URL.

```typescript
import type { ExtensionMessage } from '../shared/types'

const request: ExtensionMessage = {
  action: 'OPEN_LOGIN',
  provider: 'claude',
  payload: { fresh: true },
}
const result = await chrome.runtime.sendMessage(request)
if (!result?.ok) throw new Error(result?.error ?? 'Could not open Claude')
```

The worker rejects fresh tabs while a workflow is active. An `ok` result
acknowledges the tab operation. Readiness arrives separately through
`GET_CONNECTIONS` and `CONNECTIONS_UPDATE`. Wait for `status: 'connected'`
before sending. An ordinary web page cannot issue this command.

### Switching a conversation

| Action | Payload | Effect |
|---|---|---|
| `RESET_PROVIDER_SESSIONS` | `{ providers: ['gemini', 'grok'] }` | Navigate linked active targets to their chat entry points. |
| `RESTORE_PROVIDER_SESSIONS` | `{ urls: { chatgpt: 'https://chatgpt.com/c/example' } }` | Navigate linked tabs for all active providers. Missing or mismatched URLs use the provider entry point. |

Both stop a running workflow first, then return `{ ok: true }` or
`{ ok: false, error?: string }`. Save drafts
before navigating. Open missing tabs separately. A successful operation
can still lead to a redirect. Even `connected` only describes page readiness.
If recording the switch or navigating fails, the panel disables Send until
a successful retry. A stored pending switch survives reopening the panel.
The panel discards results for older
conversation revisions. New chat keeps the selected mode and roles.

### WorkflowStatusPayload
Used for communicating the progress of a workflow run.
```typescript
interface WorkflowStatusPayload {
  key: string;
  params?: Record<string, string | number>;
  workflowId?: string;
  sessionId?: string;
  clientId?: string;
  done?: boolean;
  cancelled?: boolean;
  progress?: {
    completed: number;
    total: number;
    recoveryAttempts: number;
    lastCheckpointAt?: number;
  };
}
```

### WorkflowDiagnosticPayload
Lifecycle diagnostics carrying routing and state metadata, sent only to the side panel. Must never contain prompts, provider response text, cookies, or credentials.
```typescript
interface WorkflowDiagnosticPayload {
  workflowId: string;
  turnId: string;
  provider: AIProvider;
  stage: string;
  requestId?: string;
  role?: string;
  attempt?: number;
  submission?: SubmissionEvidence;
  failureKind?: ProviderFailureKind;
  failureCode?: string;
  responseLength?: number;
  responseCandidateCount?: number;
  semanticResponseCandidateCount?: number;
  currentResponseLength?: number;
  generationObserved?: boolean;
  sessionId?: string;
  clientId?: string;
}
```

### StepRecoveryRequest
Issued when a workflow turn fails and requires fallback routing.
```typescript
interface StepRecoveryRequest {
  recoveryId: string;
  workflowId: string;
  sessionId: string;
  clientId: string;
  provider: AIProvider;
  failedRequestId: string;
  reason: string;
  failureKind?: ProviderFailureKind;
  retryAllowed?: boolean;
}
```
