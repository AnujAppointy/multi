import { EventEmitter } from "node:events";
import type { WorkspaceSnapshot } from "@/lib/types";

type WorkspaceEvents = {
  snapshot: WorkspaceSnapshot;
};

const globalForEvents = globalThis as typeof globalThis & {
  multigentsEvents?: EventEmitter;
};

export const workspaceEvents = globalForEvents.multigentsEvents ?? new EventEmitter();
globalForEvents.multigentsEvents = workspaceEvents;
workspaceEvents.setMaxListeners(100);

export function publishWorkspaceSnapshot(snapshot: WorkspaceEvents["snapshot"]) {
  workspaceEvents.emit(`workspace:${snapshot.workspace.id}`, snapshot);
}
