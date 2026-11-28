import { useEffect } from "react";
import { EVENTS, onEvent } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { handleAppFlush, handleMenuAction } from "./appActions";

/**
 * Boots the project state and subscribes the Main Studio window to the
 * shell events. Only this window answers soniae:app:flush: the Model Matrix
 * window has no drafts, and an early FlushDone would let the app close
 * before the editor saved.
 */
export function useMainStudioEvents(): void {
  useEffect(() => {
    const offs = [
      onEvent(EVENTS.projectChanged, (ev) => {
        useProjectStore.getState().applyChanged(ev.open, ev.path, ev.title);
      }),
      onEvent(EVENTS.menu, (ev) => {
        void handleMenuAction(ev.action);
      }),
      onEvent(EVENTS.appFlush, (ev) => {
        void handleAppFlush(ev.token);
      }),
    ];
    void useProjectStore.getState().boot();
    return () => offs.forEach((off) => off());
  }, []);
}
