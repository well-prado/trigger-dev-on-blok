// Reads what a writer of the S2 protocol sends, records to add to a stream: in JSON, in protobuf, or as one message of an open
// request, which has a byte of flags before its protobuf.
import { gunzipSync, zstdDecompressSync } from "node:zlib";

const MOST_BYTES = 2 * 1024 * 1024;
const MOST_RECORDS = 1000;

const refuse = (message) => {
  throw Object.assign(new Error(message), { code: "invalid_records" });
};

/** The members of a protobuf message, [number, value]: a number for one written so, else its bytes. */
function* members(bytes) {
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n && at < bytes.length; shift += 7n) {
      const byte = bytes[at++];
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) return value;
    }
    return refuse("The records are cut short");
  };
  while (at < bytes.length) {
    const tag = Number(varint());
    if ((tag & 7) === 0) {
      yield [tag >> 3, varint()];
      continue;
    }
    if ((tag & 7) !== 2) refuse("The records are not in the protocol of S2");
    const end = Number(varint()) + at;
    if (end > bytes.length) refuse("The records are cut short");
    yield [tag >> 3, bytes.subarray(at, end)];
    at = end;
  }
}

const base64 = (bytes) => bytes.toString("base64");

function header(bytes) {
  const pair = ["", ""];
  for (const [n, value] of members(bytes)) if (n === 1 || n === 2) pair[n - 1] = base64(value);
  return pair;
}
function record(bytes) {
  const read = { body: "", headers: [] };
  for (const [n, value] of members(bytes)) {
    if (n === 2) read.headers.push(header(value));
    if (n === 3) read.body = base64(value);
  }
  return read;
}
function input(bytes) {
  const records = [];
  for (const [n, value] of members(bytes)) {
    if (n === 1) records.push(record(value));
    // Nothing here checks them, so to go on as if they held would lose what they are for.
    else if (n === 2 || n === 3) refuse("match_seq_num and fencing_token are not supported");
  }
  return records;
}

function unpacked(frame) {
  const [flags = 0] = frame;
  const body = frame.subarray(1);
  const how = (flags >> 5) & 3;
  if (how === 0) return body;
  if (how === 3) refuse("The records are packed in an unknown way");
  try {
    return (how === 1 ? zstdDecompressSync : gunzipSync)(body, { maxOutputLength: MOST_BYTES });
  } catch {
    return refuse("The records cannot be unpacked");
  }
}

const isText = (value) => value == null || typeof value === "string";
const isPair = (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((part) => typeof part === "string");
const isRecord = (one) => one && typeof one === "object" && isText(one.body) && (one.headers == null || (Array.isArray(one.headers) && one.headers.every(isPair)));

function fromJson(bytes) {
  let said;
  try {
    said = JSON.parse(bytes.toString());
  } catch {
    refuse("The records are not JSON");
  }
  if (said?.match_seq_num != null || said?.fencing_token != null) refuse("match_seq_num and fencing_token are not supported");
  if (!Array.isArray(said?.records) || !said.records.every(isRecord)) refuse("records must be a list of { body, headers }");
  return said.records;
}

export default function execute({ frame, body, contentType, format }) {
  const isJson = frame == null && !/protobuf/.test(contentType ?? "");
  const bytes = Buffer.from(frame ?? body ?? "", "base64");
  const records = isJson ? fromJson(bytes) : input(frame == null ? bytes : unpacked(bytes));
  if (!records.length || records.length > MOST_RECORDS) refuse(`A write holds 1 to ${MOST_RECORDS} records`);
  return { records: JSON.stringify(records), format: isJson && format !== "base64" ? "raw" : "base64" };
}
