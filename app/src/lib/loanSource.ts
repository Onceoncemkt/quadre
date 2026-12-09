import type { LoanSource } from './posApi'

// Un préstamo necesita de dónde salió: un sobre o el nombre de quien lo puso.
export const loanSourceReady = (value: LoanSource) => Boolean(value.envelopeId) || (value.lender || '').trim().length >= 2
export const cleanLoanSource = (value: LoanSource): LoanSource => (value.envelopeId ? { envelopeId: value.envelopeId } : { lender: (value.lender || '').trim() })
