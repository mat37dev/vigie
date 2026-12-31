"use client";

import { useSyncExternalStore } from "react";

const noSubscription = () => () => {};

/** Whether React has taken the page over: false in the HTML of the server, and until the scripts have run. */
export function useReady(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}
