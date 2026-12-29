import type {
  AgentEvent,
  AgentTask,
  DelegationSession,
} from "@codefly/protocol";

export interface DelegationSpawnInput {
  parent: DelegationSession;
  prompt: string;
  title?: string;
  background: boolean;
  parentToolCallId: string;
  signal: AbortSignal;
  emit: (event: AgentEvent) => void;
}

export interface DelegationWaitInput {
  taskId: string;
  parent: DelegationSession;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface DelegationOutputInput {
  taskId: string;
  parent: DelegationSession;
  maxChars?: number;
}

export interface DelegationSendInput {
  taskId: string;
  parent: DelegationSession;
  message: string;
  signal: AbortSignal;
  emit: (event: AgentEvent) => void;
}

export interface DelegationStopInput {
  taskId: string;
  parent: DelegationSession;
  signal: AbortSignal;
}

/** Domain control surface injected into the agent tool executor. */
export interface AgentDelegationPort {
  spawn(input: DelegationSpawnInput): Promise<AgentTask>;
  wait(input: DelegationWaitInput): Promise<{
    task: AgentTask;
    timedOut: boolean;
  }>;
  list(parent: DelegationSession): AgentTask[];
  output(input: DelegationOutputInput): { task: AgentTask; output: string };
  send(input: DelegationSendInput): Promise<AgentTask>;
  stop(input: DelegationStopInput): Promise<AgentTask>;
  cancelTree(sessionId: string): Promise<void>;
}
