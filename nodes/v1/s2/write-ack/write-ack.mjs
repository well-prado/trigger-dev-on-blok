// Tells a writer of the S2 protocol that its records are kept, in the form it speaks (see s2/read-append@1).
function varint(value) {
  const bytes = [];
  let rest = BigInt(value);
  for (; rest > 127n; rest >>= 7n) bytes.push(Number(rest & 127n) | 128);
  return Buffer.from([...bytes, Number(rest)]);
}
// A number that is zero is left out, as protobuf does.
const number = (n, value) => (value ? Buffer.concat([varint(n << 3), varint(value)]) : Buffer.alloc(0));
const message = (n, bytes) => Buffer.concat([varint((n << 3) | 2), varint(bytes.length), bytes]);
const position = (n, { seq_num, timestamp }) => message(n, Buffer.concat([number(1, seq_num), number(2, timestamp)]));

export default function execute({ ack, framed, contentType }) {
  if (!framed && !/protobuf/.test(contentType ?? "")) return { bytes: Buffer.from(JSON.stringify({ start: ack.start, end: ack.end, tail: ack.tail })).toString("base64"), type: "application/json" };
  const said = [position(1, ack.start), position(2, ack.end), position(3, ack.tail)];
  return { bytes: Buffer.concat(framed ? [Buffer.alloc(1), ...said] : said).toString("base64"), type: framed ? "s2s/proto" : "application/protobuf" };
}
