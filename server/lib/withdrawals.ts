import type { Knex } from 'knex';

export interface WithdrawableSummary {
  totalInvestedCapital: number;
  activeInvestmentsTotal: number;
  investmentProfitsEarned: number;
  portfolioValuation: number | null;
  effectivePortfolioValue: number;
  cashBalance: number;
  availableCashBalance: number;
  totalDividendsDistributed: number;
  totalWithdrawn: number;
  pendingWithdrawals: number;
  availableBalance: number;
}

export async function computeInvestorWithdrawableSummary(
  db: Knex | Knex.Transaction,
  userId: number
): Promise<WithdrawableSummary> {
  const [profileRow, portfolios, allocations, dividends, withdrawals] = await Promise.all([
    db('investor_profiles').where({ user_id: userId }).select('cash_balance').first(),
    db('investor_portfolios').where({ user_id: userId }),
    db('share_allocations')
      .where({ user_id: userId })
      .select('plan_status', 'total_cost', 'profit_credited'),
    db('dividend_records').where({ user_id: userId, status: 'distributed' }),
    db('withdrawal_requests').where({ user_id: userId }),
  ]);

  const cashBalance = Number(profileRow?.cash_balance || 0);
  const totalInvestedCapital = portfolios.reduce(
    (sum: number, p: any) => sum + Number(p.total_invested_amount || 0),
    0
  );

  const activeInvestmentsTotal = allocations
    .filter((a: any) => (a.plan_status || 'active') === 'active')
    .reduce((sum: number, a: any) => sum + Number(a.total_cost || 0), 0);

  const investmentProfitsEarned = allocations
    .filter((a: any) => (a.plan_status || 'active') !== 'cancelled')
    .reduce((sum: number, a: any) => sum + Number(a.profit_credited || 0), 0);

  const hasExplicitValuations = portfolios.some((p: any) => p.current_unit_valuation !== null);
  const portfolioValuation = hasExplicitValuations
    ? portfolios.reduce(
        (sum: number, p: any) =>
          sum +
          Number(p.total_shares || 0) *
            Number(p.current_unit_valuation !== null ? p.current_unit_valuation : p.average_acquisition_price || 0),
        0
      )
    : null;

  const effectivePortfolioValue = portfolioValuation !== null ? portfolioValuation : totalInvestedCapital;
  // Principal currently locked inside running active investment plans stays in Active Investments
  // until plan maturity moves principal + ROI profit cleanly into cash_balance (Balance).
  const unlockedPortfolioValue = Math.max(0, effectivePortfolioValue - activeInvestmentsTotal);

  const totalDividendsDistributed = dividends.reduce(
    (sum: number, d: any) => sum + Number(d.gross_amount || 0),
    0
  );

  const totalWithdrawn = withdrawals
    .filter((w: any) => ['approved', 'completed'].includes(w.status))
    .reduce((sum: number, w: any) => sum + Number(w.amount || 0), 0);

  const pendingWithdrawals = withdrawals
    .filter((w: any) => w.status === 'pending')
    .reduce((sum: number, w: any) => sum + Number(w.amount || 0), 0);

  const grossWithdrawablePool = cashBalance + unlockedPortfolioValue + totalDividendsDistributed;
  const availableBalance = Math.max(
    0,
    Number((grossWithdrawablePool - totalWithdrawn - pendingWithdrawals).toFixed(2))
  );
  const availableCashBalance = Math.max(0, Math.min(Number(cashBalance.toFixed(2)), availableBalance));

  return {
    totalInvestedCapital: Number(totalInvestedCapital.toFixed(2)),
    activeInvestmentsTotal: Number(activeInvestmentsTotal.toFixed(2)),
    investmentProfitsEarned: Number(investmentProfitsEarned.toFixed(2)),
    portfolioValuation: portfolioValuation !== null ? Number(portfolioValuation.toFixed(2)) : null,
    effectivePortfolioValue: Number(effectivePortfolioValue.toFixed(2)),
    cashBalance: Number(cashBalance.toFixed(2)),
    availableCashBalance: Number(availableCashBalance.toFixed(2)),
    totalDividendsDistributed: Number(totalDividendsDistributed.toFixed(2)),
    totalWithdrawn: Number(totalWithdrawn.toFixed(2)),
    pendingWithdrawals: Number(pendingWithdrawals.toFixed(2)),
    availableBalance,
  };
}
