"use server";

import { auth } from "@trigger.dev/sdk";
import { chat } from "@trigger.dev/sdk/ai";
import { requireChatOwner } from "@/lib/chat-access";

const startSession = chat.createStartSessionAction("my-chat");

export async function startChatSession({ chatId }: { chatId: string }) {
  await requireChatOwner(chatId);
  return startSession({ chatId });
}

// The transport calls this on 401/403 to refresh the session token.
export async function mintChatAccessToken(chatId: string) {
  await requireChatOwner(chatId);
  return auth.createPublicToken({
    scopes: {
      read: { sessions: chatId },
      write: { sessions: chatId },
    },
    expirationTime: "1h",
  });
}
