// The messages of a chat as its page draws them. The file keeps no time for each, so they count up to 0: the order holds between
// pages, and all of them come before what is read from the stream after them.
export default async function execute({ transcript: { messages, cursors, nextCursor }, start, total }) {
  return {
    page: {
      messages: messages.map((message, index) => ({ id: message.id, message, timestamp: start + index - total })),
      ...(nextCursor && { nextCursor }),
      ...(cursors?.lastOutEventId && { lastOutEventId: cursors.lastOutEventId }),
    },
  };
}
