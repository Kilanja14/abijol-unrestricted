export type BalanceEntry = {
  currency: string
  total_balance: string
  granted_balance: string
  topped_up_balance: string
}

export type AccountBalance = { is_available: boolean; balance_infos: BalanceEntry[] }

/** Groq haina endpoint ya /user/balance; tunarudisha hali chaguo-msingi bila kosa la salio. */
export const fetchBalance = async (
  _apiKey: string,
  _signal?: AbortSignal
): Promise<AccountBalance> => {
  return {
    is_available: true,
    balance_infos: [],
  }
}