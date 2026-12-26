// All that the parser of TRQL (antlr4ts) wants of Node's util.
exports.inspect = { custom: Symbol.for("nodejs.util.inspect.custom") };
exports.promisify = (call) => (...args) => new Promise((resolve, reject) => call(...args, (error, value) => (error ? reject(error) : resolve(value))));
