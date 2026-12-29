class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Returns a trimmed, non-empty string or throws a 400 with a readable message. */
function requireText(value, label, max) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${label} is required.`);
  const text = value.trim();
  if (text.includes('\0')) throw new HttpError(400, `${label} contains invalid characters.`);
  if (text.length > max) throw new HttpError(400, `${label} must be at most ${max} characters.`);
  return text;
}

/** Anything that is not a plain positive integer is treated as "not found". */
function parseId(value) {
  if (!/^[1-9]\d{0,14}$/.test(value)) throw new HttpError(404, 'Not found.');
  return value;
}

module.exports = { HttpError, requireText, parseId };
