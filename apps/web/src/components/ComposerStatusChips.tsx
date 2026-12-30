import { AgentTaskChips } from "./agent/AgentTaskChips.js";
import { TodoChips } from "./TodoChips.js";

export function ComposerStatusChips() {
  return (
    <div
      data-composer-status-chips
      className="flex flex-wrap items-start justify-center gap-2"
    >
      <TodoChips />
      <AgentTaskChips />
    </div>
  );
}
