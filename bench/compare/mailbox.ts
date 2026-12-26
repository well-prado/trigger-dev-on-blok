// A mail server that sends nothing on: it writes each message to /mail, where contract/target.ts looks for sign-in links.
// `blokctl serve` refuses to send mail without a server.
const SAY: Record<string, string> = { EHLO: "250 mailbox", HELO: "250 mailbox", DATA: "354 go on", QUIT: "221 bye" };

Bun.listen<{ text: string; inBody: boolean }>({
  hostname: "0.0.0.0",
  port: 2525,
  socket: {
    open(socket) {
      socket.data = { text: "", inBody: false };
      socket.write("220 mailbox\r\n");
    },
    async data(socket, bytes) {
      const at = socket.data;
      at.text += bytes.toString();
      for (;;) {
        const end = at.text.indexOf(at.inBody ? "\r\n.\r\n" : "\r\n");
        if (end < 0) return;
        const said = at.text.slice(0, end);
        at.text = at.text.slice(end + (at.inBody ? 5 : 2));
        if (at.inBody) {
          at.inBody = false;
          const plain = said.replace(/(Content-Transfer-Encoding: base64\r\n(?:[^\r\n]+\r\n)*\r\n)([A-Za-z0-9+/=\r\n]+)/g, (_, head, body) => head + Buffer.from(body, "base64"));
          await Bun.write(`/mail/${crypto.randomUUID()}.eml`, plain);
          socket.write("250 kept\r\n");
        } else {
          const verb = said.slice(0, 4).toUpperCase();
          at.inBody = verb === "DATA";
          socket.write(`${SAY[verb] ?? "250 ok"}\r\n`);
        }
      }
    },
  },
});
