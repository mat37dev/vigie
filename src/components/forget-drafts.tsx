"use client";

import { useEffect } from "react";
import { forgetSignedOutDrafts } from "@/drafts/keeper";

/** On the login page: erases the local drafts of a member who just signed out. A session that expired keeps them. */
export function ForgetDrafts() {
  useEffect(() => {
    try {
      forgetSignedOutDrafts(window.sessionStorage, window.localStorage, Date.now());
    } catch {
      // Forbidden storage: nothing was stored.
    }
  }, []);
  return null;
}
