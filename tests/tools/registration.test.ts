import { describe, it, expect } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Capabilities } from "../../src/backend.js";
import { register as registerBudgets } from "../../src/tools/budgets.js";
import { register as registerAccounts } from "../../src/tools/accounts.js";
import { register as registerCategories } from "../../src/tools/categories.js";
import { register as registerPayees } from "../../src/tools/payees.js";
import { register as registerTransactions } from "../../src/tools/transactions.js";
import { register as registerScheduledTransactions } from "../../src/tools/scheduled_transactions.js";
import { register as registerMonths } from "../../src/tools/months.js";

function toolNames(capabilities: Capabilities): string[] {
  const names: string[] = [];
  const server = { tool: (name: string) => names.push(name) } as unknown as McpServer;
  for (const register of [
    registerBudgets,
    registerAccounts,
    registerCategories,
    registerPayees,
    registerTransactions,
    registerScheduledTransactions,
    registerMonths,
  ]) {
    register(server, "token", capabilities);
  }
  return names;
}

const WRITE_TOOLS = [
  "update_category_budget",
  "create_transaction",
  "update_transaction",
  "delete_transaction",
  "bulk_create_transactions",
  "create_scheduled_transaction",
  "update_scheduled_transaction",
  "delete_scheduled_transaction",
];
const PAYEE_LOCATION_TOOLS = ["list_payee_locations", "get_payee_location"];

describe("tool registration", () => {
  it("registers every tool for YNAB", () => {
    const names = toolNames({ writes: true, payeeLocations: true });
    for (const name of [...WRITE_TOOLS, ...PAYEE_LOCATION_TOOLS]) expect(names).toContain(name);
  });

  it("leaves out write and payee location tools for a read-only backend", () => {
    const names = toolNames({ writes: false, payeeLocations: false });
    for (const name of [...WRITE_TOOLS, ...PAYEE_LOCATION_TOOLS]) expect(names).not.toContain(name);
    expect(names.sort()).toEqual(
      [
        "get_account",
        "get_budget",
        "get_budget_month",
        "get_category",
        "get_payee",
        "get_scheduled_transaction",
        "get_transaction",
        "list_accounts",
        "list_budget_months",
        "list_budgets",
        "list_categories",
        "list_payees",
        "list_scheduled_transactions",
        "list_transactions",
        "list_transactions_by_account",
        "list_transactions_by_category",
        "list_transactions_by_payee",
      ].sort()
    );
  });
});
