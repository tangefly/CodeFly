import { ConversationWidthControls } from "../ConversationWidthControls.js";

/** Chat uses the same shared width preference as every other mode. */
export function ChatWidthControls({ host }: { host: HTMLDivElement | null }) {
  return <ConversationWidthControls host={host} />;
}