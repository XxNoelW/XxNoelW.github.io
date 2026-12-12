export class ApiError extends Error {
  status: number;
  code: string;
  headers: Headers;

  constructor(status: number, code: string, headers?: Headers) {
    super(code);
    this.status = status;
    this.code = code;
    this.headers = headers ?? new Headers();
  }
}
