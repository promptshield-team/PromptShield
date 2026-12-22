export interface Payment {
  employee: string;
  iban: string;
  amount: number;
}

export function netSalary(gross: number, taxRate: number): number {
  return Math.round(gross * (1 - taxRate) * 100) / 100;
}

export async function pay(payment: Payment, client: { transfer(p: Payment): Promise<void> }): Promise<void> {
  if (payment.amount <= 0) throw new Error('Nothing to pay');
  await client.transfer(payment);
}
