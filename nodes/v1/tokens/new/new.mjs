import { createHash, randomInt } from "node:crypto";

const ALPHABETS = {
  base62: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  lower: "123456789abcdefghijkmnopqrstuvwxyz",
  readable: "23456789ABCDEFGHJKLMNPQRSTUVWXYZ",
};

export default async function execute({ prefixes, length, alphabet = "base62" }) {
  const letters = ALPHABETS[alphabet];
  const tokens = prefixes.map((prefix) => {
    const value = Array.from({ length }, () => letters[randomInt(letters.length)]).join("");
    const token = prefix + value;
    return {
      token,
      hash: createHash("sha256").update(token).digest("hex"),
      hint: `${prefix}${value.slice(0, 4)}${"•".repeat(18)}${value.slice(-4)}`,
    };
  });
  return { tokens };
}
