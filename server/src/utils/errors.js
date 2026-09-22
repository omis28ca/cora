/**
 * Errors that carry an HTTP status so route handlers can stay thin and the
 * global error handler can answer with something actionable instead of a
 * generic 500 plus a stack dump.
 */
export class HttpError extends Error {
  constructor(message, { status = 500, code, hint, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "HttpError";
    this.status = status;
    if (code != null) this.code = code;
    if (hint) this.hint = hint;
    this.expose = true;
  }
}

/** A command reached the protocol stack but the device/radio rejected it. */
export class DeviceCommandError extends HttpError {
  constructor(message, options = {}) {
    super(message, { status: 502, ...options });
    this.name = "DeviceCommandError";
  }
}

export function statusFor(error) {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599) return error.status;
  if (error instanceof TypeError || error instanceof RangeError) return 400;
  return 500;
}

