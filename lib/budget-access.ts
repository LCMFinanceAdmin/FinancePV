/**
 * The UI's expression of the database rules in migration 306.
 *
 * This file does not grant access — RLS and the decision RPC do that — but it
 * keeps navigation, empty states and action buttons honest with the database.
 */

export const BUDGET_CONTROL_ROLES = [
  "FINANCE_ADMIN",
  "FINANCE_ADMIN_2",
  "FINANCE_ADMIN_3",
  "TREASURER",
  "GENERAL_MANAGER",
  "BISHOP",
  "SECRETARY",
  "ADMINISTRATOR",
] as const;

export const FINANCE_BUDGET_ROLES = [
  "FINANCE_ADMIN",
  "FINANCE_ADMIN_2",
  "FINANCE_ADMIN_3",
] as const;

export type BudgetControlRole = typeof BUDGET_CONTROL_ROLES[number];

export function canManageBudgetControl(role?: string | null): boolean {
  return BUDGET_CONTROL_ROLES.includes(role as BudgetControlRole);
}

export function isFinanceBudgetUser(role?: string | null): boolean {
  return FINANCE_BUDGET_ROLES.includes(role as typeof FINANCE_BUDGET_ROLES[number]);
}

/** The Treasurer is the sole approver of live budget-line requests. */
export function canApproveBudgetLineRequest(role?: string | null): boolean {
  return role === "TREASURER";
}

/**
 * Management may track every ministry. Everyone else is restricted to their
 * own portfolios (the server repeats the same rule in RLS).
 */
export function visibleBudgetMinistries(
  role: string | null | undefined,
  ownMinistries: string[],
  allMinistries: string[],
): string[] {
  return canManageBudgetControl(role) ? allMinistries : ownMinistries;
}

