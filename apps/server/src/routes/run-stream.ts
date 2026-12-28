import type { FastifyReply } from "fastify";
import { SSE_HEADERS, sseComment, sseFrame } from "../exec/sse.js";
import type { RunChannel } from "../llm/run-hub.js";

const RUN_HEARTBEAT_MS = 15_000;

/**
 * Streams a run channel as SSE and keeps the response attached until the run
 * finishes or the client disconnects. Detaching does not cancel the run
 * directly; the hub waits a short grace period for another reader to attach
 * (for example after a browser refresh) before aborting an abandoned run.
 */
export function attachRunStream(reply: FastifyReply, channel: RunChannel): void {
  reply.hijack();
  reply.raw.writeHead(200, SSE_HEADERS);
  reply.raw.setTimeout(0);

  let closed = false;
  let heartbeat: NodeJS.Timeout | undefined;
  let unsubscribe = (): void => undefined;

  const stop = (): void => {
    if (closed) return;
    closed = true;
    unsubscribe();
    if (heartbeat !== undefined) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
    reply.raw.removeListener("close", onClose);
  };

  const end = (): void => {
    stop();
    if (!reply.raw.writableEnded) {
      try {
        reply.raw.end();
      } catch {
        // Socket already closed.
      }
    }
  };

  const onClose = (): void => {
    stop();
  };

  const write = (chunk: string): void => {
    if (closed || reply.raw.writableEnded) return;
    try {
      reply.raw.write(chunk);
    } catch {
      stop();
    }
  };

  reply.raw.on("close", onClose);
  if (reply.raw.destroyed) {
    stop();
    return;
  }

  heartbeat = setInterval(() => {
    write(sseComment("ping"));
  }, RUN_HEARTBEAT_MS);
  heartbeat.unref?.();

  unsubscribe = channel.subscribe((frame) => {
    if (frame === null) {
      end();
      return;
    }
    write(sseFrame(String(frame.seq), frame.event));
  });

  if (closed) {
    // The channel finished (or the socket closed) while replaying.
    unsubscribe();
  }
}
