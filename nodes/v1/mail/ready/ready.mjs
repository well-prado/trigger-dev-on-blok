// A page asks before it promises a mail. Only `blokctl serve` needs the server filled in: elsewhere
// mail/send-template@1 keeps the letter in .blok/mail-outbox.
export default async function execute(_input, ctx) {
  return { ready: Boolean(ctx.connections?.mail?.host) || process.env.BLOK_MODE !== "serve" };
}
