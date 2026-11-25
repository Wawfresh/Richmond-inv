import type { Knex } from 'knex';

export interface WithdrawableSummary {
  totalInvestedCapital: number;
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
  const [profileRow, portfolios, dividends, withdrawals] = await Promise.all([
    db('investor_profiles').where({ user_id: userId }).select('cash_balance').first(),
    db('investor_portfolios').where({ user_id: userId }),
    db('dividend_records').where({ user_id: userId, status: 'distributed' }),
    db('withdrawal_requests').where({ user_id: userId }),
  ]);

  const cashBalance = Number(profileRow?.cash_balance || 0);
  const totalInvestedCapital = portfolios.reduce(
    (sum: number, p: any) => sum + Number(p.total_invested_amount || 0),
    0
  );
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

  const grossWithdrawablePool = cashBalance + effectivePortfolioValue + totalDividendsDistributed;
  const availableBalance = Math.max(
    0,
    Number((grossWithdrawablePool - totalWithdrawn - pendingWithdrawals).toFixed(2))
  );
  const availableCashBalance = Math.max(0, Math.min(Number(cashBalance.toFixed(2)), availableBalance));

  return {
    totalInvestedCapital: Number(totalInvestedCapital.toFixed(2)),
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
