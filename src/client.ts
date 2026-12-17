import * as ynab from "ynab";

let apiBaseUrl: string | undefined;

/**
 * Points every client at another YNAB-shaped API, such as the budget app's
 * (see backend.ts). Undefined keeps the SDK's own YNAB address.
 */
export function setApiBaseUrl(url: string | undefined): void {
  apiBaseUrl = url;
}

export function getClient(token: string): ynab.API {
  return apiBaseUrl ? new ynab.API(token, apiBaseUrl) : new ynab.API(token);
}
