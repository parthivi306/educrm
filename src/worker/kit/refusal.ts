/** A deliberate "no". Anything else that is thrown counts as a fault. */
export class Refusal extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** One answer for "does not exist" and "not yours", so neither can be told apart. */
export const notAvailable = () => new Refusal(404, 'not_available', "This student isn't available to you.");
export const badRequest = (message: string, code = 'invalid') => new Refusal(422, code, message);
export const conflict = (message: string, code = 'changed', extra = {}) => new Refusal(409, code, message, extra);
