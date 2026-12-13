"use client";

import { createContext, useContext } from "react";

/**
 * What a chat screen needs from the app that shows it. The website and the desktop app draw a thread with the same
 * components; each says here how it reaches a picture it stored.
 */
export type ChatHost = {
  /** Where a message's picture is read from: still in the app (a `data:` address) or stored. */
  pictureSrc(value: string): string;
};

const HostContext = createContext<ChatHost>({ pictureSrc: (value) => value });
export const ChatHostProvider = HostContext.Provider;
export const useChatHost = () => useContext(HostContext);
