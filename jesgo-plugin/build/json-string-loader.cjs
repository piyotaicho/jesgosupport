const LZString = require('lz-string')

module.exports = function jsonStringLoader (source) {
  const callback = this.async()
  const options = this.getOptions ? this.getOptions() : {}
  const shouldCompress = options?.compress === true

  try {
    const text = source.toString()
    if (shouldCompress) {
      const minified = JSON.stringify(JSON.parse(text))
      const compressed = LZString.compressToBase64(minified)
      const output = [
        "const { decompressFromBase64 } = require('lz-string');",
        `const decoded = decompressFromBase64(${JSON.stringify(compressed)});`,
        "if (decoded == null) { throw new Error('JSON decode failed in json-string-loader output.'); }",
        'module.exports = decoded;'
      ].join('\n')
      callback(null, output)
      return
    }

    callback(null, `module.exports = ${JSON.stringify(text)};`)
  } catch (error) {
    callback(error)
  }
}
