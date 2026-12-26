// The parser of TRQL (antlr4ts) checks itself with Node's assert, which a browser does not have.
module.exports = function assert(ok, message) {
  if (!ok) throw new Error(message ?? "Assertion failed");
};
