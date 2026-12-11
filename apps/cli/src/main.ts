#!/usr/bin/env bun
import { createTaraAccount, createTaraApi, createTaraApps, createTaraChat, createTaraModels, waitForDevice } from "@tara/sdk";
import { createInterface } from "node:readline";

import { run } from "./commands.ts";
import { checkBaseUrl, coreUrlFor, fileSession } from "./session.ts";

const baseUrl = checkBaseUrl(process.env.TARA_API_URL ?? "http://127.0.0.1:4871");
const coreUrl = checkBaseUrl(process.env.TARA_CORE_URL ?? coreUrlFor(baseUrl));

// Input is read line by line, only once a command asks, so piped answers are not lost.
let input: ReturnType<typeof createInterface> | undefined;
let lines: AsyncIterator<string> | undefined;

process.exitCode = await run(process.argv.slice(2), {
  baseUrl,
  store: fileSession(),
  api: (token) => createTaraApi({ baseUrl, token }),
  apps: (token) => createTaraApps({ baseUrl: coreUrl, token }),
  chat: (token) => createTaraChat({ baseUrl: coreUrl, token }),
  account: (token) => createTaraAccount({ baseUrl: coreUrl, token }),
  models: (token) => createTaraModels({ baseUrl: coreUrl, token }),
  waitForDevice: (api, login) => waitForDevice(api, "tara-cli", login),
  out: (line) => console.log(line),
  async ask(question) {
    input ??= createInterface({ input: process.stdin });
    lines ??= input[Symbol.asyncIterator]();
    process.stdout.write(question);
    const next = await lines.next();
    return next.done ? null : next.value;
  },
});
input?.close();
