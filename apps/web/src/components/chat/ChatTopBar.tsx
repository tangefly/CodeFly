import { Menu } from "lucide-react";
import { selectCurrentChatSession, useAppStore } from "../../lib/store.js";
import { Button } from "../ui.js";

/** Top bar for plain conversations: model status only, no permissions. */
export function ChatTopBar() {
  const session = useAppStore(selectCurrentChatSession);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);

  return (
    <header
      data-ui-font=""
      className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur sm:px-4"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="打开对话列表"
        onClick={toggleSidebar}
        className="lg:hidden"
      >
        <Menu className="h-4 w-4" />
      </Button>

      <div className="min-w-0 flex-1">
        {session ? (
          <h1 className="truncate text-[15px] font-semibold">{session.title}</h1>
        ) : (
          <div>
            <h1 className="text-[15px] font-semibold">对话</h1>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              选择或新建一个对话
            </p>
          </div>
        )}
      </div>

    </header>
  );
}
